import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { isBusinessType } from "./business-types.js";
import {
  applyKitAnswer,
  categoryQuestion,
  findKit,
  kitTurn,
  parseKits,
  pickSamples,
  pickThemes,
  rankByRelevance,
  searchTerms,
} from "./interview-kits.js";
import { emptyInterviewProfile, MAX_QUESTIONS, mergeProfile } from "./interview-model.js";

const kits = parseKits(readFileSync(new URL("./interview-questions.md", import.meta.url), "utf8"));
const kit = (id) => kits.find((item) => item.id === id);

test("every kind in interview-questions.md is complete", () => {
  assert.deepEqual(kits.map((item) => item.label), [
    "Social media influencer (packages)",
    "Educational institutions",
    "Educational trainers",
    "Gyms",
    "Home food",
    "Women's apparel",
    "Hospitals and clinics",
    "CPAs and accountants",
    "Auto care and repair",
    "Restaurants",
    "Hostels",
    "Something else",
  ]);
  for (const item of kits) {
    assert.ok(isBusinessType(item.type), `${item.id}: type`);
    assert.ok(item.audience && item.voice && item.avoid, `${item.id}: who it's for, voice and avoid`);
    assert.ok(item.themes.length >= 4, `${item.id}: post topics`);
    assert.ok(item.questions.length >= 5 && item.questions.length < MAX_QUESTIONS, `${item.id}: questions`);
    assert.equal(item.questions[0].field, "about", `${item.id}: starts with what they do`);
    assert.ok(new Set(item.samples.map((sample) => sample.app)).size >= 3, `${item.id}: sample posts on 3 apps`);
    for (const sample of item.samples) {
      const words = sample.text.replace(/\{\w+(?:\|([^}]*))?\}/g, "$1").split(/\s+/).length;
      assert.ok(words >= 12 && words <= 60, `${item.id}: a sample post of ${words} words`);
      assert.doesNotMatch(sample.text, /₹|\$\d|%\s*off|\b\d{10}\b/i, `${item.id}: no prices or numbers in samples`);
    }
  }
});

test("questions, hints, tap answers and longer answers are read", () => {
  const voice = kit("influencer").questions.find((question) => question.field === "voice");
  assert.deepEqual(voice.answers[0], { label: "Fun and lively", value: "Fun and lively, full of energy, like talking to a friend on camera." });
  const offerings = kit("gym").questions.find((question) => question.field === "offerings");
  assert.equal(offerings.multi, true);
  assert.ok(offerings.answers.length > 6);
  assert.equal(kit("gym").questions.find((question) => question.field === "city").hint, "Indiranagar, Bengaluru");
});

test("broken sections and unknown fields are left out, not fatal", () => {
  const parsed = parseKits([
    "## Notes", "No id, so not a kind.",
    "## Bakery", "- id: bakery", "- type: restaurant", "### Questions",
    "1. **about** — What do you bake?", "2. **favouriteColour** — Not a field", "3. **about** — Asked twice",
    "## Spaceships", "- id: ships", "- type: rockets", "### Questions", "1. **about** — What?",
  ].join("\n"));
  assert.deepEqual(parsed.map((item) => item.id), ["bakery"]);
  assert.deepEqual(parsed[0].questions.map((question) => question.field), ["about"]);
});

test("the search folds plurals and ranks the best match first", () => {
  assert.deepEqual(searchTerms("The Dentists and clinics"), ["dentist", "clinic"]);
  const ranked = rankByRelevance("crossfit and personal training", ["Yoga", "Personal training", "CrossFit", "Steam and shower"]);
  assert.deepEqual(ranked.slice(0, 2).map(({ item }) => item).sort(), ["CrossFit", "Personal training"]);
  assert.equal(ranked[3].score, 0);
});

test("picking from the dropdown, or typing, finds the kind", () => {
  assert.equal(findKit(kits, "Gyms").kit.id, "gym");
  assert.equal(findKit(kits, "Gyms").matched, "picked");
  assert.equal(findKit(kits, "dental clinic").kit.id, "hospital");
  assert.equal(findKit(kits, "PG for working women").kit.id, "hostel");
  assert.equal(findKit(kits, "tiffin service from my home").kit.id, "home-food");
  assert.equal(findKit(kits, "zzz").kit.id, "other");
  assert.equal(findKit(kits, "skip").kit.id, "other");
  assert.equal(categoryQuestion(kits).choices.length, kits.length);
});

test("tap answers are ranked by what the owner already said", () => {
  const turns = [{ field: "category", answer: "Hospitals and clinics" }, { field: "about", answer: "Dental and eye care clinic" }, { field: "name", answer: "Smile Care" }];
  const profile = mergeProfile(emptyInterviewProfile(), { about: "Dental and eye care clinic", name: "Smile Care" });
  const turn = kitTurn(kits, profile, turns);
  assert.equal(turn.next.field, "offerings");
  assert.deepEqual(turn.next.suggestions.slice(0, 2).sort(), ["Dental care", "Eye care"]);
  assert.equal(turn.next.suggestions.length, 6);
});

test("a tapped short answer saves its longer text", () => {
  const voice = kit("influencer").questions.find((question) => question.field === "voice");
  assert.match(applyKitAnswer(emptyInterviewProfile(), voice, "Funny").voice, /everyday jokes/);
  assert.equal(applyKitAnswer(emptyInterviewProfile(), voice, "Very chill").voice, "Very chill");
});

test("a whole interview, start to finish, from one kit", () => {
  const turns = [{ question: "Kind?", field: "category", answer: "Restaurants" }];
  let turn = kitTurn(kits, emptyInterviewProfile(), turns);
  assert.equal(turn.reply, "Great.");
  assert.equal(turn.next.total, kit("restaurant").questions.length + 1);
  const answers = { about: "Biryani and kebabs, dine-in and delivery", name: "Paradise Biryani House", offerings: "Biryani, Family combos", city: "Kukatpally", hours: "skip", whatsapp: "I'll add it later" };
  while (!turn.done) {
    turns.push({ question: turn.next.question, field: turn.next.field, answer: answers[turn.next.field] || "" });
    turn = kitTurn(kits, turn.profile, turns);
  }
  const { draft } = turn;
  assert.equal(draft.type, "restaurant");
  assert.equal(draft.kindLabel, "Restaurants");
  assert.deepEqual(draft.offerings, ["Biryani", "Family combos"]);
  assert.equal(draft.hours, "");
  assert.equal(draft.whatsapp, "");
  assert.equal(draft.audience, kit("restaurant").audience, "a skipped question falls back on the kind");
  assert.equal(draft.themes.length, 5);
  assert.equal(draft.samples.length, 3);
  assert.equal(new Set(draft.samples.map((sample) => sample.app)).size, 3);
  assert.deepEqual(draft.samples.map((sample) => sample.day), [...draft.samples.map((sample) => sample.day)].sort((a, b) => ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(a) - ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(b)));
  for (const sample of draft.samples) assert.doesNotMatch(sample.text, /[{}]/);
  assert.ok(draft.samples.some((sample) => sample.text.includes("Paradise Biryani House")));
});

test("sample posts use the owner's details, with fallbacks when they skipped", () => {
  const known = mergeProfile(emptyInterviewProfile(), { name: "Neel Boutique", about: "Kurtas and sarees", offerings: ["Kurtas", "Sarees"], city: "Jaipur", hours: "11 am to 9 pm" });
  const samples = pickSamples(kit("womens-apparel"), known);
  assert.ok(samples.every((sample) => !/[{}]/.test(sample.text)));
  assert.ok(samples.some((sample) => sample.text.includes("Jaipur")));
  const clinic = pickSamples(kit("hospital"), mergeProfile(emptyInterviewProfile(), { name: "Smile Care", about: "Dental and eye clinic", offerings: ["Dental care", "Eye care"] }));
  assert.ok(clinic.every((sample) => !/\b(?<![.!?] )Eye care/.test(sample.text.replace(/^Eye care/, ""))), "tapped answers read naturally mid-sentence");
  assert.ok(clinic.some((sample) => /dental care and eye care/.test(sample.text)));
  const unknown = pickSamples(kit("womens-apparel"), emptyInterviewProfile());
  assert.equal(unknown.length, 3);
  assert.ok(unknown.every((sample) => !/[{}]/.test(sample.text)));
  assert.equal(pickThemes(kit("gym"), mergeProfile(emptyInterviewProfile(), { about: "nutrition and diet coaching" }))[0], "Nutrition basics");
});
