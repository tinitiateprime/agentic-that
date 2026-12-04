import assert from "node:assert/strict";
import test from "node:test";
import {
  BusinessInputError,
  businessOfPersona,
  businessSkill,
  businessView,
  coerceBusinessesDocument,
  journeySteps,
  listOf,
  newBusiness,
  nextStep,
  ownsPost,
  postOwnership,
  profileGaps,
  readBusinessDraft,
  setBusinessStaff,
  updateBusiness,
} from "./business-model.js";
import { businessType, BUSINESS_TYPES } from "./business-types.js";

const NOW = Date.parse("2026-12-04T10:00:00Z");

test("a new business takes its voice, themes and plan from its type when left empty", () => {
  const business = newBusiness({ name: "Saffron Table", type: "restaurant" }, { userId: "u1", now: NOW });
  const type = businessType("restaurant");
  assert.equal(business.profile.voice, type.voice);
  assert.deepEqual(business.profile.themes, type.themes);
  assert.deepEqual(Object.keys(business.cadence).sort(), Object.keys(type.cadence).sort());
  assert.deepEqual(business.staffPersonaIds, []);
  assert.equal(business.createdByUserId, "u1");
});

test("what the person typed wins over the type's defaults", () => {
  const business = newBusiness({ name: "Threads", type: "clothing", voice: "Bold and witty", themes: "Drops; Fits", offerings: "Kurtas\nSarees" }, { now: NOW });
  assert.equal(business.profile.voice, "Bold and witty");
  assert.deepEqual(business.profile.themes, ["Drops", "Fits"]);
  assert.deepEqual(business.profile.offerings, ["Kurtas", "Sarees"]);
});

test("a business needs a name and a known type", () => {
  assert.throws(() => newBusiness({ name: " ", type: "restaurant" }), BusinessInputError);
  assert.throws(() => newBusiness({ name: "X", type: "spaceship" }), /Choose what kind of business/);
});

test("links get https and phone numbers are checked", () => {
  const business = newBusiness({ name: "Cafe", type: "restaurant", website: "cafe.example", phone: "+91 98450 12345" }, { now: NOW });
  assert.equal(business.profile.website, "https://cafe.example/");
  assert.throws(() => newBusiness({ name: "Cafe", type: "restaurant", mapsUrl: "javascript:alert(1)" }), /must start with https/);
  assert.throws(() => newBusiness({ name: "Cafe", type: "restaurant", phone: "call me" }), /phone number/);
});

test("updating changes only the fields given", () => {
  const business = newBusiness({ name: "Cafe", type: "restaurant", city: "Pune" }, { now: NOW });
  updateBusiness(business, { profile: { hours: "8am–10pm" } }, { now: NOW + 1000 });
  assert.equal(business.profile.city, "Pune");
  assert.equal(business.profile.hours, "8am–10pm");
  assert.equal(business.name, "Cafe");
});

test("a person posts for one business at most", () => {
  const document = coerceBusinessesDocument({
    businesses: [
      newBusiness({ name: "A", type: "restaurant" }, { now: NOW }),
      newBusiness({ name: "B", type: "clothing" }, { now: NOW }),
    ],
  });
  const [a, b] = document.businesses;
  const knownPersonaIds = ["p1", "p2"];
  setBusinessStaff(document, a.id, ["p1", "p2"], { knownPersonaIds });
  setBusinessStaff(document, b.id, ["p2"], { knownPersonaIds });
  assert.deepEqual(a.staffPersonaIds, ["p1"]);
  assert.deepEqual(b.staffPersonaIds, ["p2"]);
  assert.equal(businessOfPersona(document.businesses, "p2").id, b.id);
  assert.throws(() => setBusinessStaff(document, a.id, ["gone"], { knownPersonaIds }), /no longer a persona/);
});

test("the skill lists only facts that were given", () => {
  const business = newBusiness({ name: "Saffron Table", type: "restaurant", hours: "11–11", offerings: "Dosa" }, { now: NOW });
  const skill = businessSkill(business);
  assert.match(skill, /^# Saffron Table/);
  assert.match(skill, /Hours: 11–11/);
  assert.doesNotMatch(skill, /Phone:/);
  assert.match(skill, /## Menu highlights\n- Dosa/);
});

test("the home walks through the steps in order, and only people can be skipped", () => {
  const business = newBusiness({ name: "Cafe", type: "restaurant" }, { now: NOW });
  assert.deepEqual(profileGaps(business), ["a short description", "menu highlights", "where it is", "a phone or WhatsApp number"]);
  let steps = journeySteps(business, {});
  assert.deepEqual(steps.map((step) => step.id), ["accounts", "google", "contact", "people", "posts"]);
  assert.equal(nextStep(steps).id, "accounts");
  assert.match(steps[2].detail, /phone or WhatsApp number, the address or Google Maps link, opening hours/);
  assert.equal(steps[1].optional, true);

  updateBusiness(business, { accounts: { instagram: { accountId: "acc" } }, profile: { phone: "+91 98450 12345", city: "Pune", address: "MG Road", hours: "9–9" } });
  steps = journeySteps(business, { linkedApps: ["instagram"] });
  assert.equal(nextStep(steps).id, "google");
  business.google = { accountId: "z1", name: "Cafe" };
  steps = journeySteps(business, { linkedApps: ["instagram"] });
  assert.equal(nextStep(steps).id, "people");
  assert.equal(businessView(business, {}).google.name, "Cafe");
  assert.match(steps[0].detail, /Posting on Instagram/);

  updateBusiness(business, { skippedSteps: ["people", "posts"] });
  assert.deepEqual(business.skippedSteps, ["people"]);
  steps = journeySteps(business, { linkedApps: ["instagram"] });
  assert.equal(nextStep(steps).id, "posts");
  assert.equal(nextStep(journeySteps(business, { linkedApps: ["instagram"], upcoming: 3 })), null);

  const view = businessView(business, { linkedApps: ["instagram"], upcoming: 1 });
  assert.equal(view.next, null);
  assert.equal(view.comingSoon.length, 5);
  assert.ok(view.comingSoon.every((item) => item.use));
});

test("a single persona owns every brand post; with several, only posts on its own accounts", () => {
  const one = newBusiness({ name: "A", type: "restaurant", accounts: { instagram: { accountId: "acc_a" } } }, { now: NOW });
  const two = newBusiness({ name: "B", type: "clothing", accounts: { instagram: { accountId: "acc_b" } } }, { now: NOW });
  one.staffPersonaIds = ["p1"];
  const alone = postOwnership(one, [one]);
  assert.equal(ownsPost(alone, { accountId: "acc_b" }), true);
  assert.equal(ownsPost(alone, { personaId: "p2" }), false);
  const shared = postOwnership(one, [one, two]);
  assert.equal(ownsPost(shared, { accountId: "acc_a" }), true);
  assert.equal(ownsPost(shared, { accountId: "acc_b" }), false);
  assert.equal(ownsPost(shared, { accountId: "" }), false);
  assert.equal(ownsPost(shared, { personaId: "p1" }), true);
});

test("an AI draft is read safely", () => {
  assert.equal(readBusinessDraft(null), null);
  assert.equal(readBusinessDraft({ name: "" }), null);
  const draft = readBusinessDraft({ name: "Dosa Point", type: "nonsense", offerings: ["Dosa", "Dosa", "Idli"], themes: "A;B" }, "dosa place");
  assert.equal(draft.type, "other");
  assert.deepEqual(draft.offerings, ["Dosa", "Idli"]);
  assert.deepEqual(draft.themes, ["A", "B"]);
  assert.equal(draft.oneLine, "dosa place");
  assert.deepEqual(draft.samples, []);
  const withSamples = readBusinessDraft({ name: "Dosa Point", samples: [{ app: "Google", day: "saturday", text: "Weekend thali" }, { app: "tiktok", text: "Hi" }, { app: "facebook", text: "" }, { text: "four" }, { text: "five" }] });
  assert.deepEqual(withSamples.samples.map((item) => [item.app, item.day, item.text]), [["google", "Sat", "Weekend thali"], ["instagram", "", "Hi"], ["instagram", "", "four"]]);
});

test("every business type is complete", () => {
  for (const type of BUSINESS_TYPES) {
    for (const field of ["label", "example", "offeringsLabel", "audience", "voice", "avoid"]) assert.ok(type[field], `${type.id}.${field}`);
    assert.ok(type.themes.length >= 4, type.id);
    for (const part of ["posts", "link", "google", "website", "whatsapp", "phone"]) assert.ok(type.uses[part], `${type.id}.uses.${part}`);
  }
  assert.deepEqual(listOf("- a\n• b; c"), ["a", "b", "c"]);
});

test("a creator gets no Google Maps step, and is reached by email, WhatsApp or website", () => {
  const creator = newBusiness({ name: "Fit with Asha", type: "creator" }, { now: NOW });
  let steps = journeySteps(creator, {});
  assert.deepEqual(steps.map((step) => step.id), ["accounts", "contact", "people", "posts"]);
  assert.match(steps[1].title, /followers reach you/);
  assert.match(steps[1].detail, /an email, WhatsApp or website/);
  assert.deepEqual(profileGaps(creator), ["a short description", "what you make", "an email, WhatsApp or website"]);
  updateBusiness(creator, { profile: { website: "asha.fit" } });
  steps = journeySteps(creator, {});
  assert.equal(steps[1].done, true);
  assert.equal(businessView(creator, {}).words.peopleTitle, "Followers");
});
