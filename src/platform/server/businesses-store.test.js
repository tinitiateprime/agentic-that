import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

process.env.DATA_STORE = "json";
process.env.BUSINESSES_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), "businesses-store-"));

const {
  businessesTestHooks,
  changeBusiness,
  createBusiness,
  deleteBusiness,
  draftBusiness,
  getBusiness,
  listBusinesses,
  setStaffVoices,
} = await import("./businesses-store.js");

const soon = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString();
let prompts = [];

businessesTestHooks.use({
  personas: async () => [{ id: "p_chef", name: "Arjun" }, { id: "p_host", name: "Meera" }],
  accounts: async () => [
    { id: "acc_ig", platform: "instagram", name: "@saffron" },
    { id: "acc_fb", platform: "facebook", name: "Saffron" },
    { id: "acc_other", platform: "instagram", name: "@threads" },
  ],
  calendar: async () => ({
    people: [],
    posts: [
      { id: "row:p_chef:1", personaId: "p_chef", at: soon(5), app: "instagram" },
      { id: "row:p_host:1", personaId: "p_host", at: soon(5), app: "instagram" },
      { id: "upload:1", personaId: null, accountId: "acc_ig", at: soon(10), app: "instagram" },
      { id: "upload:2", personaId: null, accountId: "acc_other", at: soon(10), app: "instagram" },
      { id: "upload:3", personaId: null, accountId: "acc_ig", at: soon(-10), app: "instagram" },
      { id: "upload:4", personaId: null, accountId: "acc_ig", at: soon(24 * 9), app: "instagram" },
    ],
  }),
  ai: async (prompt) => {
    prompts.push(prompt);
    return { type: "restaurant", name: "Saffron Table", about: "A South Indian restaurant.", offerings: ["Dosa", "Filter coffee"], themes: ["Dish of the day"] };
  },
});

const owner = { workspaceId: "ws_1", userId: "u_1" };

test("a business is made, and its home shows only its own coming posts", async () => {
  const { business } = await createBusiness(owner, { name: "Saffron Table", type: "restaurant", accounts: { instagram: { accountId: "acc_ig" } } });
  assert.equal(business.typeLabel, "Restaurant or café");
  await setStaffVoices(owner, business.id, ["p_chef"]);
  const home = await getBusiness("ws_1", business.id);
  assert.deepEqual(home.business.staff, [{ id: "p_chef", name: "Arjun" }]);
  // The only persona: Arjun's post and every brand post, not Meera's, nor past or far-off ones.
  assert.deepEqual(home.upcoming.map((post) => post.id), ["row:p_chef:1", "upload:1", "upload:2"]);
  assert.equal(home.business.next.id, "contact");
});

test("a person moves to the business they're added to", async () => {
  const { business: shop } = await createBusiness(owner, { name: "Threads", type: "clothing", staffPersonaIds: ["p_chef", "p_host"] });
  // Arjun already posts for Saffron Table, so only Meera joins at creation.
  assert.deepEqual(shop.staff.map((person) => person.id), ["p_host"]);
  // With two personas, Saffron Table keeps only posts on its own accounts.
  const saffronHome = await getBusiness("ws_1", (await listBusinesses("ws_1")).businesses[0].id);
  assert.deepEqual(saffronHome.upcoming.map((post) => post.id), ["row:p_chef:1", "upload:1"]);
  const list = await listBusinesses("ws_1");
  const saffron = list.businesses.find((item) => item.name === "Saffron Table");
  await setStaffVoices(owner, shop.id, ["p_chef", "p_host"]);
  const after = await listBusinesses("ws_1");
  assert.deepEqual(after.businesses.find((item) => item.id === saffron.id).staff, []);
  assert.equal(after.personas.find((item) => item.id === "p_chef").businessId, shop.id);
  assert.ok(after.types.length > 3);
});

test("names are unique and accounts must be the workspace's own, on the right app", async () => {
  await assert.rejects(createBusiness(owner, { name: "saffron table", type: "restaurant" }), /already a persona/);
  const { businesses } = await listBusinesses("ws_1");
  const id = businesses[0].id;
  await assert.rejects(changeBusiness(owner, id, { accounts: { instagram: { accountId: "acc_fb" } } }), /on facebook, not instagram/);
  await assert.rejects(changeBusiness(owner, id, { accounts: { instagram: { accountId: "nope" } } }), /isn't connected/);
  const { business } = await changeBusiness(owner, id, { profile: { city: "Bengaluru", phone: "+91 98450 12345" } });
  assert.equal(business.profile.city, "Bengaluru");
});

test("one line becomes a draft to check", async () => {
  prompts = [];
  const draft = await draftBusiness({ oneLine: "dosa place in Koramangala" });
  assert.equal(draft.name, "Saffron Table");
  assert.deepEqual(draft.offerings, ["Dosa", "Filter coffee"]);
  assert.match(prompts[0], /dosa place in Koramangala/);
  await assert.rejects(draftBusiness({ oneLine: "x" }), /Describe your business/);
});

test("deleting a business leaves its people alone", async () => {
  const { businesses } = await listBusinesses("ws_1");
  await deleteBusiness(owner, businesses[1].id);
  const after = await listBusinesses("ws_1");
  assert.equal(after.businesses.length, 1);
  assert.equal(after.personas.length, 2);
  await assert.rejects(getBusiness("ws_1", businesses[1].id), /no longer exists/);
});
