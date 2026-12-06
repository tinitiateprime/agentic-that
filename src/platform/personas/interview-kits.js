// The interview without the AI. interview-questions.md holds a "kit" for each
// kind of business: its questions, tap-to-answer suggestions, who it's for,
// how its posts sound, post topics and sample posts. The owner picks their
// kind from a dropdown (or types it, and the closest kit is found), then gets
// that kit's questions one at a time. At the end the "Meet <name>" draft is
// filled from the answers and the kit.
//
// "Retrieval" here is a small keyword search (BM25) over the kit: it decides
// which suggestions, topics and sample posts best match what the owner said.
// It runs on the server in a few milliseconds and costs no AI credits.
//
// Pure: interview-kits-store.js reads the file, businesses-store.js runs turns.

import { isBusinessType } from "./business-types.js";
import { listOf, readBusinessDraft } from "./business-model.js";
import { applyPlainAnswer, askedBefore, draftFromInterview, MAX_QUESTIONS, mergeProfile } from "./interview-model.js";

/** The profile fields a kit question may fill (the interview's own fields). */
export const KIT_FIELDS = ["about", "name", "offerings", "city", "address", "hours", "whatsapp", "phone", "email", "website", "audience", "voice", "avoid", "priceRange"];
const SAMPLE_APPS = ["instagram", "facebook", "google", "linkedin", "x", "youtube"];
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
/** Tap-to-answer chips shown under a question. */
const MAX_SUGGESTIONS = 6;
const THEME_COUNT = 5;
const SAMPLE_COUNT = 3;

const clean = (value, limit = 600) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, limit);
const splitList = (value) => String(value || "").split(/\s*;\s*/).map((item) => item.trim()).filter(Boolean);

// ---------------------------------------------------------------------------
// Reading the markdown

function readAnswer(raw) {
  const [label, expansion] = String(raw).split(/\s*(?:→|->)\s*/);
  return { label: clean(label, 60), value: clean(expansion || label, 400) };
}

/**
 * The kits in interview-questions.md, in file order. Sections without an `id`
 * (like "How to edit") are notes, not kits. Anything malformed is left out
 * rather than breaking the interview.
 */
export function parseKits(markdown) {
  const kits = [];
  let kit = null;
  let part = "";
  let question = null;
  let collecting = false;

  const finishKit = () => {
    if (!kit) return;
    const seen = new Set();
    kit.questions = kit.questions.filter((item) => {
      if (!KIT_FIELDS.includes(item.field) || seen.has(item.field) || !item.question) return false;
      seen.add(item.field);
      return true;
    }).slice(0, MAX_QUESTIONS - 1);
    if (kit.id && kit.label && isBusinessType(kit.type) && kit.questions.length && !kits.some((item) => item.id === kit.id)) kits.push(kit);
    kit = null;
  };

  for (const line of String(markdown || "").replace(/\r\n?/g, "\n").split("\n")) {
    const heading = line.match(/^(#{2,3})\s+(.+?)\s*$/);
    if (heading?.[1] === "##") {
      finishKit();
      kit = { id: "", type: "", label: clean(heading[2], 60), keywords: [], example: "", audience: "", voice: "", avoid: "", themes: [], questions: [], samples: [] };
      part = "meta";
      question = null;
      collecting = false;
      continue;
    }
    if (!kit) continue;
    if (heading?.[1] === "###") {
      const name = heading[2].toLowerCase();
      part = name.startsWith("about") ? "about" : name.startsWith("post topic") ? "themes" : name.startsWith("question") ? "questions" : name.startsWith("sample") ? "samples" : "";
      question = null;
      collecting = false;
      continue;
    }

    const indent = line.match(/^ */)[0].length;
    const bullet = line.match(/^\s*-\s+(.+?)\s*$/)?.[1];
    if (part === "meta" || part === "about") {
      const pair = bullet?.match(/^(\w+):\s*(.*)$/);
      if (!pair) continue;
      const [, key, value] = pair;
      if (key === "id") kit.id = clean(value, 40).toLowerCase();
      else if (key === "type") kit.type = clean(value, 40).toLowerCase();
      else if (key === "keywords") kit.keywords = value.split(/\s*,\s*/).map((item) => clean(item, 60)).filter(Boolean);
      else if (key === "example") kit.example = clean(value, 200);
      else if (["audience", "voice", "avoid"].includes(key)) kit[key] = clean(value, key === "avoid" ? 600 : 400);
    } else if (part === "themes") {
      if (bullet) kit.themes.push(clean(bullet, 80));
    } else if (part === "questions") {
      const start = line.match(/^\d+\.\s+\*\*(\w+)\*\*\s*[—–-]+\s*(.+?)\s*$/);
      if (start) {
        question = { field: start[1], question: clean(start[2], 200), hint: "", answers: [], multi: false };
        kit.questions.push(question);
        collecting = false;
        continue;
      }
      if (!question || !bullet) continue;
      const pair = indent <= 4 ? bullet.match(/^(hint|answers|several):\s*(.*)$/i) : null;
      if (pair) {
        const key = pair[1].toLowerCase();
        collecting = key === "answers" && !pair[2];
        if (key === "hint") question.hint = clean(pair[2], 120);
        else if (key === "several") question.multi = /^(yes|true)$/i.test(pair[2].trim());
        else question.answers.push(...splitList(pair[2]).map(readAnswer));
      } else if (collecting && indent > 4) {
        question.answers.push(readAnswer(bullet));
      }
    } else if (part === "samples") {
      const sample = bullet?.match(/^(\w+)\s*,\s*(\w+)\s*:\s*(.+)$/);
      if (!sample) continue;
      const app = sample[1].toLowerCase();
      const day = WEEKDAYS.find((name) => sample[2].toLowerCase().startsWith(name.toLowerCase()));
      if (SAMPLE_APPS.includes(app) && day) kit.samples.push({ app, day, text: clean(sample[3]) });
    }
  }
  finishKit();
  return kits;
}

// ---------------------------------------------------------------------------
// Retrieval: a small BM25 keyword search

const STOP_WORDS = new Set("a an and are as at be but by do for from has have i in is it its me my of on or our so that the their them they this to us was we what with you your".split(" "));

function stem(word) {
  if (word.length > 4 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (word.length > 5 && word.endsWith("ing")) return word.slice(0, -3);
  if (word.length > 4 && /(sh|ch|x|ss)es$/.test(word)) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

/** The searchable words of a text: lower case, no filler words, simple plurals folded. */
export function searchTerms(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 1 && !STOP_WORDS.has(word))
    .map(stem);
}

/**
 * `items` ranked by how well they match `query`, best first; equal scores keep
 * their order. Each result is { item, score }.
 */
export function rankByRelevance(query, items, toText = String) {
  const wanted = [...new Set(searchTerms(query))];
  const documents = items.map((item) => searchTerms(toText(item)));
  const count = documents.length || 1;
  const averageLength = documents.reduce((sum, words) => sum + words.length, 0) / count || 1;
  const frequency = new Map(wanted.map((term) => [term, documents.filter((words) => words.includes(term)).length]));
  return items
    .map((item, index) => {
      const words = documents[index];
      let score = 0;
      for (const term of wanted) {
        const found = words.filter((word) => word === term).length;
        if (!found) continue;
        const rarity = Math.log(1 + (count - frequency.get(term) + 0.5) / (frequency.get(term) + 0.5));
        score += rarity * ((found * 2.2) / (found + 1.2 * (0.25 + 0.75 * (words.length / averageLength))));
      }
      return { item, score, index };
    })
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .map(({ item, score }) => ({ item, score }));
}

/** What the owner has said so far, as one search query. */
function profileQuery(profile) {
  return [profile.about, ...(profile.offerings || []), profile.audience, profile.name].filter(Boolean).join(" ");
}

// ---------------------------------------------------------------------------
// The kind of business

export function genericKit(kits) {
  return kits.find((kit) => kit.id === "other") || kits[kits.length - 1];
}

/**
 * The kit for the owner's answer to "What kind of business is it?": the one
 * they picked from the dropdown, else the closest by keywords, else the
 * general one. `matched` says which.
 */
export function findKit(kits, answer) {
  const value = clean(answer, 200).toLowerCase();
  const exact = kits.find((kit) => kit.label.toLowerCase() === value || kit.id === value);
  if (exact) return { kit: exact, matched: "picked" };
  if (!value || value === "skip") return { kit: genericKit(kits), matched: "none" };
  const [best] = rankByRelevance(value, kits, (kit) => `${kit.label} ${kit.keywords.join(" ")} ${kit.keywords.join(" ")} ${kit.example}`);
  if (best?.score > 0) return { kit: best.item, matched: "search" };
  return { kit: genericKit(kits), matched: "none" };
}

/** The first question: the dropdown of kinds. */
export function categoryQuestion(kits) {
  return {
    question: "Hi! What kind of business is it? Pick the closest one.",
    field: "category",
    placeholder: "dental clinic",
    suggestions: [],
    choices: kits.map((kit) => ({ id: kit.id, label: kit.label })),
    multi: false,
    step: 1,
    total: null,
  };
}

// ---------------------------------------------------------------------------
// Questions and answers

function suggestionsFor(question, profile) {
  const labels = question.answers.map((answer) => answer.label);
  if (labels.length <= MAX_SUGGESTIONS) return labels;
  return rankByRelevance(profileQuery(profile), labels).slice(0, MAX_SUGGESTIONS).map(({ item }) => item);
}

function nextKitQuestion(kit, profile, turns) {
  const question = kit.questions.find((item) => !askedBefore(turns, item.field));
  if (!question) return null;
  return {
    question: question.question,
    field: question.field,
    placeholder: question.hint,
    suggestions: suggestionsFor(question, profile),
    multi: question.multi,
    step: turns.length + 1,
    total: kit.questions.length + 1,
  };
}

/** The owner's answer into its field; a tapped "Short → longer" answer saves the longer text. */
export function applyKitAnswer(profile, question, answer) {
  const said = clean(answer, 1200);
  if (!question) return profile;
  const expanded = question.answers.find((item) => item.label.toLowerCase() === said.toLowerCase());
  return applyPlainAnswer(profile, question.field, expanded ? expanded.value : said);
}

const THANKS = ["Got it.", "Lovely.", "Thanks!", "Nice.", "Perfect."];

function kitOf(kits, turns) {
  const answer = turns.find((turn) => turn.field === "category")?.answer || "";
  return findKit(kits, answer);
}

// ---------------------------------------------------------------------------
// The finished draft

/** Names that keep their capital letter mid-sentence. */
const PROPER = new Set(["instagram", "facebook", "youtube", "google", "linkedin", "whatsapp", "north", "south", "chinese", "indian", "monday", "saturday", "sunday"]);

/** "Eye care" reads as "eye care" mid-sentence; "CrossFit", "GST filing" and "Instagram reel" stay as they are. */
function midSentence(value) {
  return String(value || "").replace(/^([A-Z])([a-z]+)\b/, (word, first, rest) => (PROPER.has(word.toLowerCase()) ? word : `${first.toLowerCase()}${rest}`));
}

function fillTemplate(template, profile) {
  const offerings = profile.offerings || [];
  const values = {
    name: profile.name,
    offering: offerings[0],
    offering2: offerings[1],
    offerings: offerings.length > 1 ? `${offerings.slice(0, Math.min(3, offerings.length) - 1).join(", ")} and ${offerings[Math.min(3, offerings.length) - 1]}` : offerings[0],
    city: profile.city || profile.address,
    hours: profile.hours,
  };
  let missing = 0;
  let used = 0;
  const filled = template.replace(/\{(\w+)(?:\|([^}]*))?\}/g, (_, key, fallback = "", offset) => {
    let value = clean(values[key], 200);
    if (!value) missing += 1;
    else used += 1;
    // What they sell and when they're open read as part of the sentence, unless they start one.
    const startsSentence = /(^|[.!?:]\s+)$/.test(template.slice(0, offset));
    if (value && key === "hours" && !startsSentence) value = midSentence(value);
    else if (value && key.startsWith("offering") && !startsSentence) value = key === "offerings" ? value.split(/(, | and )/).map(midSentence).join("") : midSentence(value);
    return value || fallback;
  });
  return { text: clean(filled), missing, used };
}

/** The kit's post topics that best match the business. */
export function pickThemes(kit, profile) {
  return rankByRelevance(profileQuery(profile), kit.themes).slice(0, THEME_COUNT).map(({ item }) => item);
}

/** Three sample posts on different apps, best matches first, then in weekday order. */
export function pickSamples(kit, profile) {
  const ranked = rankByRelevance(profileQuery(profile), kit.samples, (sample) => sample.text.replace(/\{\w+(?:\|[^}]*)?\}/g, " "))
    .map(({ item, score }) => ({ ...item, ...fillTemplate(item.text, profile), score }))
    // Posts that use what the owner told us come before ones that fall back on general words.
    .sort((left, right) => left.missing - right.missing || right.used - left.used || right.score - left.score);
  const chosen = [];
  for (const sample of ranked) {
    if (chosen.length >= SAMPLE_COUNT) break;
    if (!chosen.some((item) => item.app === sample.app)) chosen.push(sample);
  }
  chosen.sort((left, right) => WEEKDAYS.indexOf(left.day) - WEEKDAYS.indexOf(right.day));
  return readBusinessDraft({ name: "x", samples: chosen.map(({ app, day, text }) => ({ app, day, text })) })?.samples || [];
}

/** The "Meet <name>" draft: the owner's answers, with the kit filling what they didn't say. */
export function kitDraft(kit, profile, turns) {
  const filled = mergeProfile(profile, {
    type: profile.type || kit.type,
    audience: profile.audience || kit.audience,
    voice: profile.voice || kit.voice,
    avoid: profile.avoid || kit.avoid,
    themes: profile.themes?.length ? profile.themes : listOf(pickThemes(kit, profile), THEME_COUNT, 80),
  });
  const about = turns.find((turn) => turn.field === "about")?.answer;
  return { ...draftFromInterview(filled, pickSamples(kit, filled), about && about !== "skip" ? about : filled.about), kindLabel: kit.id === "other" ? "" : kit.label };
}

/**
 * One turn of the interview from a kit: the last answer read into the
 * profile, then the kit's next question, or the finished draft.
 * `turns` has at least the answer to the first question.
 */
export function kitTurn(kits, startProfile, turns) {
  const { kit, matched } = kitOf(kits, turns);
  const last = turns[turns.length - 1];
  const skipped = /^(|skip|i'?m not sure|not sure|i'?ll add it later|it doesn'?t have a name yet)$/i.test(clean(last.answer));
  let profile = mergeProfile(startProfile, { type: kit.type });
  let reply;
  if (last.field === "category") {
    reply = matched === "search" ? `Got it, I'll ask about ${kit.label.toLowerCase()}.` : matched === "picked" ? "Great." : "No problem.";
  } else {
    profile = applyKitAnswer(profile, kit.questions.find((item) => item.field === last.field), last.answer);
    reply = skipped ? "No problem." : THANKS[(turns.length - 1) % THANKS.length];
  }
  const next = turns.length >= MAX_QUESTIONS ? null : nextKitQuestion(kit, profile, turns);
  if (!next) return { profile, reply, next: null, done: true, kit: kit.id, draft: kitDraft(kit, profile, turns) };
  return { profile, reply, next, done: false, kit: kit.id };
}
