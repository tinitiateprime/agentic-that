// Setting up a business by talking, not by filling a form. AgenticThat asks
// one simple question at a time, with answers to tap, and fills in the
// profile from what the owner says. The AI picks the next question; if it's
// slow or unsure, a fixed list of plain questions takes over, so the owner is
// never stuck. Pure: businesses-store.js asks the AI.

import { BUSINESS_TYPES, businessType, isBusinessType } from "./business-types.js";
import { listOf, readBusinessDraft } from "./business-model.js";

/** Never more than this many questions: then the preview, and the rest can come later. */
export const MAX_QUESTIONS = 8;
/** Not before this many, unless everything that matters is known. */
export const MIN_QUESTIONS = 4;

const text = (value, limit) => String(value ?? "").replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").trim().slice(0, limit);

/** The profile fields an interview fills, and how long each may be. */
const FIELDS = {
  name: 80, type: 40, about: 1200, city: 80, address: 300, hours: 400, whatsapp: 40, phone: 40,
  email: 254, website: 500, audience: 400, voice: 400, avoid: 600, priceRange: 80,
};
const LIST_FIELDS = { offerings: 12, themes: 6 };

export function emptyInterviewProfile() {
  return { name: "", type: "", about: "", offerings: [], city: "", address: "", hours: "", whatsapp: "", phone: "", email: "", website: "", audience: "", voice: "", avoid: "", priceRange: "", themes: [] };
}

/** Takes the known, non-empty fields from `incoming` into `profile`. */
export function mergeProfile(profile, incoming = {}) {
  const next = { ...emptyInterviewProfile(), ...profile };
  for (const [field, limit] of Object.entries(FIELDS)) {
    const value = text(incoming?.[field], limit);
    if (!value) continue;
    if (field === "type" && !isBusinessType(value)) continue;
    // A phone number must look like one; anything else is left for the owner to give again.
    if ((field === "whatsapp" || field === "phone") && !/^\+?[\d\s().-]{6,20}$/.test(value)) continue;
    next[field] = value;
  }
  for (const [field, limit] of Object.entries(LIST_FIELDS)) {
    const items = listOf(incoming?.[field], limit, 120);
    if (items.length) next[field] = items;
  }
  return next;
}

/** What's still missing, most useful first. */
export function missingFields(profile) {
  const type = profile.type ? businessType(profile.type) : null;
  const local = type ? type.local : true;
  const missing = [];
  if (!profile.about) missing.push("about");
  if (!profile.name) missing.push("name");
  if (!profile.type) missing.push("type");
  if (!profile.offerings?.length) missing.push("offerings");
  if (!profile.city && !profile.address) missing.push("city");
  if (local && !profile.hours) missing.push("hours");
  if (!profile.whatsapp && !profile.phone && !profile.email && !profile.website) missing.push("whatsapp");
  if (!profile.audience) missing.push("audience");
  if (!profile.voice) missing.push("voice");
  return missing;
}

/** The interview can end: what matters is known and enough was asked, or the limit is reached. */
export function interviewDone(profile, asked) {
  if (asked >= MAX_QUESTIONS) return true;
  const essentials = ["about", "name", "type", "offerings"].every((field) => !missingFields(profile).includes(field));
  return essentials && asked >= MIN_QUESTIONS;
}

// ---------------------------------------------------------------------------
// Plain questions for when the AI is slow or unsure. Each fills one field.

const FALLBACK = {
  about: { question: "What does your business do? Say it the way you'd tell a friend.", placeholder: "We make fresh idli and dosa every morning", suggestions: [] },
  name: { question: "What's your business called?", placeholder: "Annapoorna Tiffins", suggestions: ["It doesn't have a name yet"] },
  type: { question: "Which of these is closest to your business?", placeholder: "", suggestions: BUSINESS_TYPES.map((type) => type.label) },
  offerings: { question: "What are the main things you sell or offer?", placeholder: "Your 3 or 4 best sellers", suggestions: [], multi: true },
  city: { question: "Which area or city are you in?", placeholder: "Hebbal, Bengaluru", suggestions: [] },
  hours: { question: "When are you open?", placeholder: "Every day, 10 am to 9 pm", suggestions: ["Every day", "Mornings only", "Monday to Saturday", "Evenings only"] },
  whatsapp: { question: "What's your WhatsApp number? Customers can order or ask there.", placeholder: "+91 98450 12345", suggestions: ["I'll add it later"] },
  audience: { question: "Who usually buys from you?", placeholder: "People who live or work nearby", suggestions: ["Families nearby", "Office-goers", "Students", "Everyone in the area"] },
  voice: { question: "How should your posts sound?", placeholder: "", suggestions: ["Warm and friendly", "Simple and clear", "Fun and lively", "Calm and professional"] },
};

/** Questions about the same thing: a WhatsApp number, phone, email or website are all "how to reach you". */
const TOPICS = { whatsapp: "contact", phone: "contact", email: "contact", website: "contact", city: "place", address: "place" };
const topicOf = (field) => TOPICS[field] || field;

/** Whether this (or the same thing in other words) was asked already, so it's never asked twice. */
export function askedBefore(turns, field) {
  return turns.some((turn) => topicOf(turn.field) === topicOf(field));
}

/** The next plain question, or null when nothing is missing. */
export function fallbackQuestion(profile, asked = []) {
  const field = missingFields(profile).find((item) => !askedBefore(asked, item));
  if (!field) return null;
  return { field, multi: false, ...FALLBACK[field] };
}

/** The owner's answer to a plain question, put straight into its field (no AI to read it). */
export function applyPlainAnswer(profile, field, answer) {
  const value = text(answer, 1200);
  if (!value || /^(skip|i'?m not sure|not sure|i'?ll add it later|it doesn'?t have a name yet)$/i.test(value)) return profile;
  if (field === "type") {
    const match = BUSINESS_TYPES.find((type) => type.label.toLowerCase() === value.toLowerCase());
    return match ? mergeProfile(profile, { type: match.id }) : profile;
  }
  if (field === "offerings") return mergeProfile(profile, { offerings: value.split(/\s*(?:,|;|\n| and )\s*/i) });
  if (field === "whatsapp" && !/\d{6,}/.test(value.replace(/[\s().-]/g, ""))) return profile;
  return mergeProfile(profile, { [field]: value });
}

// ---------------------------------------------------------------------------
// The AI's turn

/**
 * @param {{ profile: any, turns: Array<{ question: string, answer: string, field?: string }>, finish?: boolean }} input
 */
export function interviewPrompt({ profile, turns, finish = false }) {
  const asked = turns.length;
  const missing = missingFields(profile);
  return [
    "You help a small business owner set up their business on AgenticThat, a tool that writes and posts their social media for them.",
    "Many owners are not used to forms or marketing words. You ask ONE short, friendly question at a time, in very simple English (a 12-year-old should understand it), and turn their answers into a profile.",
    "",
    "The profile so far (JSON):",
    JSON.stringify(profile),
    "",
    "The conversation so far:",
    turns.length ? turns.map((turn, index) => `Q${index + 1}: ${turn.question}\nA${index + 1}: ${turn.answer || "(skipped)"}`).join("\n") : "(nothing yet)",
    "",
    "Do this:",
    "1. Update the profile with facts from the answers. Never invent facts, names, prices, numbers or addresses. Fix obvious spelling. If they said the name, use it exactly.",
    `2. "type" is one of: ${BUSINESS_TYPES.map((type) => `"${type.id}" (${type.label})`).join(", ")}. Work it out from what they do; a food stall or tiffin service is "restaurant".`,
    "3. Fill what you can infer safely: audience, voice, themes (4-6 post topics) and avoid (what posts must never say), from what they told you.",
    finish
      ? "4. This is the last turn: set next to null and done to true."
      : `4. Never ask again about something already asked, even in other words: if they skipped or said "later" to a WhatsApp number, don't ask for a phone, email or website either. Choose the most useful next question for what's still missing (${missing.join(", ") || "nothing important"}). Order of importance: what they do, the name, what they sell, where they are, when they're open, a WhatsApp number, who buys, how posts should sound. Don't ask what you already know, don't ask two things at once, and don't use words like "profile", "audience", "brand voice" or "offerings". ${asked + 1} of at most ${MAX_QUESTIONS} questions.`,
    '5. "placeholder" is an example answer in their situation (like "+91 98450 12345" or "Idli, dosa, vada"), not an instruction and without "e.g.". Give 2 to 5 short "suggestions" the owner can tap, guessed from what they said (for example their likely items, hours or customers). Each under 6 words. For a phone number or a name, give at most one suggestion like "I\'ll add it later".',
    `6. Set "done" to true when you know what they do, the name, the kind and what they sell, and at least ${MIN_QUESTIONS} questions were answered; or after ${MAX_QUESTIONS}.`,
    "7. When done, also write \"samples\": 3 example posts for this week, as { \"app\", \"day\", \"text\" } (app: instagram, facebook, google, linkedin, x or youtube; day Mon-Sun; 25-60 words in their voice; never invent prices, offers or dates).",
    "",
    'Answer as JSON only: {"profile": {"name","type","about","offerings":[],"city","address","hours","whatsapp","phone","email","website","audience","voice","avoid","themes":[]}, "reply": "a warm 3-10 word reaction to their last answer, or empty", "next": {"question","field","placeholder","suggestions":[],"multi": false} or null, "done": false, "samples": []}',
  ].join("\n");
}

/** The AI's answer, made safe. Returns null when it can't be used (then the plain questions take over). */
export function readInterviewTurn(raw, profile) {
  if (!raw || typeof raw !== "object") return null;
  const merged = mergeProfile(profile, raw.profile || {});
  const next = raw.next && typeof raw.next === "object" && text(raw.next.question, 200)
    ? {
      question: text(raw.next.question, 200),
      field: text(raw.next.field, 40),
      // An example answer, never "e.g. …" or "Enter your …".
      placeholder: /^(enter|type|write|add|your)\b/i.test(text(raw.next.placeholder, 120)) ? "" : text(raw.next.placeholder, 120).replace(/^e\.?\s?g\.?[:,]?\s*/i, ""),
      suggestions: listOf(raw.next.suggestions, 5, 60),
      // What they sell is usually several things: tap a few, then Done.
      multi: raw.next.multi === true || ["offerings", "themes"].includes(text(raw.next.field, 40)),
    }
    : null;
  const samples = readBusinessDraft({ name: merged.name || "x", samples: raw.samples })?.samples || [];
  return { profile: merged, reply: text(raw.reply, 80), next, done: raw.done === true || !next, samples };
}

/** The finished interview as the draft the "Meet <name>" preview shows. */
export function draftFromInterview(profile, samples = [], oneLine = "") {
  return {
    name: profile.name,
    type: profile.type || "other",
    oneLine: text(oneLine || profile.about, 300),
    about: profile.about,
    city: profile.city,
    offerings: profile.offerings,
    audience: profile.audience,
    voice: profile.voice,
    avoid: profile.avoid,
    themes: profile.themes,
    samples,
    // Kept for the profile once it's made: where, when and how to reach them.
    address: profile.address,
    hours: profile.hours,
    whatsapp: profile.whatsapp,
    phone: profile.phone,
    email: profile.email,
    website: profile.website,
  };
}
