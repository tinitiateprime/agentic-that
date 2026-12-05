import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

process.env.DATA_STORE = "json";
process.env.BUSINESSES_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), "people-store-"));

const { businessesTestHooks, createBusiness, getBusiness } = await import("./businesses-store.js");
const { addPerson, draftPerson, makePersonAvatar, peopleOverview, peopleTestHooks, personProfile, photoFromDataUrl, updatePersonProfile, uploadPersonPhoto } = await import("./people-store.js");
const { personCadence, suggestedPeople, topicChoices } = await import("../personas/people-model.js");

const accounts = [
  { id: "acc_brand_ig", platform: "instagram", name: "@annapoorna", enabled: true },
  { id: "acc_ravi_ig", platform: "instagram", name: "@ravi.cooks", enabled: true },
  { id: "acc_ravi_fb", platform: "facebook", name: "Ravi K", enabled: true },
  { id: "acc_meena_ig", platform: "instagram", name: "@meena", enabled: true },
];
let personas = [{ id: "p_meena", name: "Meena", accounts: { instagram: { accountId: "acc_meena_ig" } }, autoFill: false, linkedApps: ["instagram"] }];
const created = [];

businessesTestHooks.use({ personas: async () => personas, accounts: async () => accounts, calendar: async () => ({ people: [], posts: [] }) });
peopleTestHooks.use({
  accounts: async () => accounts,
  personas: async () => personas,
  ai: async (prompt) => ({ about: "I'm Ravi, the head chef.", voice: "Warm and proud of the food.", sample: `Our batter rests overnight. ${prompt.includes("How we make it") ? "Here's how we make it." : ""}` }),
  create: async (_principal, input) => {
    const persona = { id: `p_${created.length + 1}`, ...input, linkedApps: Object.keys(input.accounts) };
    created.push(input);
    personas = [...personas, persona];
    return persona;
  },
});

const owner = { workspaceId: "ws_people", userId: "u_1" };
let id;

test("suggestions come from the kind of business, with why and what to post", async () => {
  const { business } = await createBusiness(owner, { name: "Annapoorna Tiffins", type: "restaurant", accounts: { instagram: { accountId: "acc_brand_ig" } } });
  id = business.id;
  const overview = await peopleOverview("ws_people", id);
  assert.deepEqual(overview.suggestions.map((role) => role.id), ["owner", "cook", "server"]);
  assert.ok(overview.suggestions[1].why);
  assert.equal(overview.suggestions[1].topics[0], "How we make it");
  // Not the business's own account, nor one that's already someone's.
  assert.deepEqual(overview.accounts.map((account) => account.id), ["acc_ravi_ig", "acc_ravi_fb"]);
});

test("a draft of their voice and a sample post, and a plain one when the AI is busy", async () => {
  const { draft } = await draftPerson("ws_people", id, { name: "Ravi", roleId: "cook", role: "Head chef", topics: ["How we make it"] });
  assert.equal(draft.voice, "Warm and proud of the food.");
  assert.match(draft.sample, /how we make it/);
  assert.match(draft.skill, /^# Ravi/);
  peopleTestHooks.use({ ai: async () => { throw new Error("busy"); } });
  const plain = (await draftPerson("ws_people", id, { name: "Ravi", role: "Head chef", topics: ["Recipes"] })).draft;
  assert.match(plain.about, /I'm Ravi, the head chef at Annapoorna Tiffins/);
  assert.equal(plain.sample, "");
  await assert.rejects(draftPerson("ws_people", id, { name: " " }), /their name/);
});

test("adding someone needs their OK, their own accounts, and links them with their role", async () => {
  await assert.rejects(addPerson(owner, id, { name: "Ravi", consent: false }), /Ask them first/);
  await assert.rejects(addPerson(owner, id, { name: "Ravi", consent: true, accountIds: ["acc_brand_ig"] }), /Annapoorna Tiffins's own account/);
  await assert.rejects(addPerson(owner, id, { name: "Ravi", consent: true, accountIds: ["acc_ravi_ig"] }, { canUseApp: () => false }), /can't post on instagram/);
  const result = await addPerson(owner, id, { name: "Ravi", roleId: "cook", role: "Head chef", topics: ["How we make it"], writer: "ai", consent: true, accountIds: ["acc_ravi_ig", "acc_ravi_fb"] });
  assert.equal(result.person.name, "Ravi");
  const input = created.at(-1);
  assert.equal(input.autoFill, true);
  assert.equal(input.holdFirstWeek, true);
  assert.deepEqual(Object.keys(input.cadence).sort(), ["facebook", "instagram"]);
  assert.equal(input.cadence.instagram.perWeek, 3);
  const { business } = await getBusiness("ws_people", id);
  assert.deepEqual(business.staff.map((person) => [person.name, person.role, person.writer]), [["Ravi", "Head chef", "ai"]]);
  // The cook is now filled, so it isn't suggested again.
  const overview = await peopleOverview("ws_people", id);
  assert.deepEqual(overview.suggestions.map((role) => role.id), ["owner", "server"]);
});

test("someone who writes their own posts gets no AI plan", async () => {
  await addPerson(owner, id, { name: "Jay", roleId: "owner", role: "Owner", writer: "self", consent: true });
  const input = created.at(-1);
  assert.equal(input.autoFill, false);
  assert.deepEqual(input.cadence, {});
});

test("the plan and topics are plain and gentle", () => {
  const business = { type: "clothing", cadence: { instagram: { perWeek: 6, times: ["19:00"] } }, profile: { themes: ["Drops"] } };
  assert.deepEqual(personCadence(business, ["instagram", "linkedin", "reddit"]), { linkedin: { perWeek: 3, times: ["19:00"] }, instagram: { perWeek: 3, times: ["19:00"] } });
  assert.deepEqual(topicChoices(business, "maker").slice(0, 4), ["How a piece is made", "Fabrics and prints", "Fitting tips", "Drops"]);
  assert.equal(suggestedPeople({ type: "salon", staffRoles: { p1: { roleId: "owner" } } }).length, 1);
});

test("a person's profile: change details, add a photo, then make them the video presenter", async () => {
  const ravi = personas.find((persona) => persona.name === "Ravi");
  const updates = [];
  const saved = [];
  let driveReady = false;
  peopleTestHooks.use({
    update: async (_principal, personaId, change) => {
      updates.push(change);
      personas = personas.map((persona) => (persona.id === personaId ? { ...persona, ...change } : persona));
    },
    driveStatus: async () => (driveReady ? { ready: true } : { ready: false, reason: "Connect Google on Publishing first." }),
    saveToDrive: async (_ws, folders, files) => { saved.push({ folders, files }); return { folderUrl: "https://drive/f", files: [{ id: "file_1" }] }; },
    setPhoto: async (_ws, personaId, { photoFileId }) => {
      personas = personas.map((persona) => (persona.id === personaId ? { ...persona, profile: { hasPhoto: Boolean(photoFileId), savedAt: "2026-12-05T10:00:00Z" } } : persona));
    },
  });

  const profile = await personProfile("ws_people", id, ravi.id);
  assert.equal(profile.person.role, "Head chef");
  assert.equal(profile.drive.ready, false);
  await assert.rejects(personProfile("ws_people", id, "p_meena"), /aren't one of/);

  // Who writes: the AI plan goes when they write their own.
  const after = await updatePersonProfile(owner, id, ravi.id, { name: "Ravi Kumar", role: "Chef", writer: "self" });
  assert.deepEqual(updates.at(-1), { name: "Ravi Kumar", autoFill: false, cadence: {} });
  assert.equal(after.person.role, "Chef");

  const jpeg = `data:image/jpeg;base64,${Buffer.from("fake jpeg").toString("base64")}`;
  assert.throws(() => photoFromDataUrl("data:image/gif;base64,AAAA"), /JPG, PNG or WebP/);
  await assert.rejects(uploadPersonPhoto(owner, id, ravi.id, { dataUrl: jpeg }), /Connect Google/);
  await assert.rejects(makePersonAvatar(owner, id, ravi.id, { consent: true }), /Add a clear photo/);
  driveReady = true;
  const withPhoto = await uploadPersonPhoto(owner, id, ravi.id, { dataUrl: jpeg });
  assert.equal(withPhoto.person.photo, true);
  assert.deepEqual(saved.at(-1).folders, ["Personas", "Ravi Kumar"]);
  assert.equal(saved.at(-1).files[0].name, "Ravi Kumar - profile photo.jpg");

  // Only with their OK; they stay one of the people and keep their settings.
  await assert.rejects(makePersonAvatar(owner, id, ravi.id, {}), /Ask them first/);
  const updatesBefore = updates.length;
  const result = await makePersonAvatar(owner, id, ravi.id, { consent: true });
  assert.equal(result.business.avatar.personaId, ravi.id);
  assert.equal(result.business.avatar.fromPerson, true);
  assert.ok(result.business.staff.some((person) => person.id === ravi.id));
  assert.equal(updates.length, updatesBefore);
  assert.equal((await personProfile("ws_people", id, ravi.id)).person.isAvatar, true);
});
