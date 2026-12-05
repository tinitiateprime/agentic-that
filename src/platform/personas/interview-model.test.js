import assert from "node:assert/strict";
import test from "node:test";
import {
  applyPlainAnswer,
  askedBefore,
  draftFromInterview,
  emptyInterviewProfile,
  fallbackQuestion,
  interviewDone,
  interviewPrompt,
  MAX_QUESTIONS,
  mergeProfile,
  missingFields,
  readInterviewTurn,
} from "./interview-model.js";

test("answers merge into the profile, and nonsense is left out", () => {
  const profile = mergeProfile(emptyInterviewProfile(), { name: " Annapoorna Tiffins ", type: "spaceship", whatsapp: "call me", offerings: "Idli; Dosa\nPongal" });
  assert.equal(profile.name, "Annapoorna Tiffins");
  assert.equal(profile.type, "");
  assert.equal(profile.whatsapp, "");
  assert.deepEqual(profile.offerings, ["Idli", "Dosa", "Pongal"]);
  assert.equal(mergeProfile(profile, { name: "" }).name, "Annapoorna Tiffins", "an empty answer never wipes what's known");
});

test("the most useful missing thing comes first; a creator isn't asked for hours", () => {
  assert.deepEqual(missingFields(emptyInterviewProfile()).slice(0, 3), ["about", "name", "type"]);
  const creator = mergeProfile(emptyInterviewProfile(), { about: "Workout videos", name: "Fit Asha", type: "creator", offerings: ["Reels"], city: "Pune" });
  assert.ok(!missingFields(creator).includes("hours"));
});

test("plain questions keep going without the AI, and answers go into their field", () => {
  let profile = emptyInterviewProfile();
  const asked = [];
  let question = fallbackQuestion(profile, asked);
  assert.equal(question.field, "about");
  profile = applyPlainAnswer(profile, "about", "Morning tiffins from 5 to 9, fresh batter");
  asked.push({ field: "about" });
  question = fallbackQuestion(profile, asked);
  assert.equal(question.field, "name");
  assert.equal(applyPlainAnswer(profile, "name", "It doesn't have a name yet").name, "");
  profile = applyPlainAnswer(profile, "type", "Restaurant or café");
  assert.equal(profile.type, "restaurant");
  profile = applyPlainAnswer(profile, "offerings", "idli, dosa and vada");
  assert.deepEqual(profile.offerings, ["idli", "dosa", "vada"]);
  assert.equal(applyPlainAnswer(profile, "whatsapp", "later").whatsapp, "");
});

test("the interview ends when what matters is known, or at the limit", () => {
  const known = mergeProfile(emptyInterviewProfile(), { about: "Tiffins", name: "Annapoorna", type: "restaurant", offerings: ["Idli"] });
  assert.equal(interviewDone(known, 3), false);
  assert.equal(interviewDone(known, 4), true);
  assert.equal(interviewDone(emptyInterviewProfile(), MAX_QUESTIONS), true);
});

test("the AI's turn is read safely", () => {
  const profile = emptyInterviewProfile();
  assert.equal(readInterviewTurn(null, profile), null);
  const turn = readInterviewTurn({
    profile: { name: "Annapoorna Tiffins", type: "restaurant", about: "Fresh tiffins 5-9 am" },
    reply: "Lovely, fresh every morning!",
    next: { question: "What are your best items?", field: "offerings", suggestions: ["Idli", "Dosa", "Pongal", "Vada", "Chutney", "Coffee"] },
    done: false,
  }, profile);
  assert.equal(turn.profile.type, "restaurant");
  assert.equal(turn.next.suggestions.length, 5);
  assert.equal(turn.done, false);
  assert.equal(readInterviewTurn({ profile: {}, next: null }, profile).done, true);
});

test("the prompt keeps it simple and never asks in marketing words", () => {
  const prompt = interviewPrompt({ profile: emptyInterviewProfile(), turns: [{ question: "What does your business do?", answer: "tiffins 5 to 9" }] });
  assert.match(prompt, /ONE short, friendly question/);
  assert.match(prompt, /don't use words like "profile", "audience", "brand voice"/);
  assert.match(prompt, /A1: tiffins 5 to 9/);
  assert.match(interviewPrompt({ profile: emptyInterviewProfile(), turns: [], finish: true }), /last turn/);
});

test("the finished interview becomes the preview's draft, keeping hours and WhatsApp", () => {
  const draft = draftFromInterview(mergeProfile(emptyInterviewProfile(), { name: "Annapoorna", about: "Tiffins", hours: "5–9 am", whatsapp: "+91 98450 12345" }), [], "tiffins 5 to 9");
  assert.equal(draft.type, "other");
  assert.equal(draft.hours, "5–9 am");
  assert.equal(draft.whatsapp, "+91 98450 12345");
  assert.equal(draft.oneLine, "tiffins 5 to 9");
});

test("never the same thing twice: a phone isn't asked after WhatsApp was skipped", () => {
  const turns = [{ question: "WhatsApp?", field: "whatsapp", answer: "I'll add it later" }];
  assert.equal(askedBefore(turns, "phone"), true);
  assert.equal(askedBefore(turns, "hours"), false);
  const profile = mergeProfile(emptyInterviewProfile(), { about: "Tiffins", name: "A", type: "restaurant", offerings: ["Idli"], city: "Hebbal", hours: "5–9" });
  assert.equal(fallbackQuestion(profile, turns).field, "audience");
});

test("hints are examples, not instructions", () => {
  const read = (placeholder) => readInterviewTurn({ profile: {}, next: { question: "Q?", field: "name", placeholder } }, emptyInterviewProfile()).next.placeholder;
  assert.equal(read("e.g. Hebbal Tiffin Center"), "Hebbal Tiffin Center");
  assert.equal(read("Enter your WhatsApp number"), "");
});
