import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

process.env.DATA_STORE = "json";
process.env.BUSINESSES_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), "business-posts-"));

const { businessesTestHooks, changeBusinessRecord, createBusiness } = await import("./businesses-store.js");
const { businessPostsTestHooks, draftBusinessPost, draftPostPrompt, postChannels, publishBusinessPost } = await import("./business-posts-store.js");

const accounts = [
  { id: "acc_fb", platform: "facebook", displayName: "Saffron Table", enabled: true },
  { id: "acc_ig", platform: "instagram", displayName: "@saffron", enabled: true },
  { id: "acc_li", platform: "linkedin", displayName: "Arun", enabled: true, linkedinManagedPages: [{ id: "page_1", name: "Saffron Table" }] },
];
const sent = { uploads: [], google: [] };

businessesTestHooks.use({ personas: async () => [], accounts: async () => accounts.map((account) => ({ ...account, name: account.displayName })), calendar: async () => ({ people: [], posts: [] }) });
businessPostsTestHooks.use({
  snapshot: async () => ({ accounts, uploads: [] }),
  createUploads: async (_principal, inputs) => { sent.uploads.push(...inputs); return inputs; },
  google: async (_principal, _id, input) => { sent.google.push(input); return { post: {} }; },
  ai: async (prompt) => ({ text: prompt.includes("thali") ? "Weekend thali is back." : "Fresh dosa today." }),
});

const owner = { workspaceId: "ws_p", userId: "u_1" };
let id;

test("channels: its own text-friendly accounts and Google, never Instagram", async () => {
  const { business } = await createBusiness(owner, {
    name: "Saffron Table",
    type: "restaurant",
    accounts: { facebook: { accountId: "acc_fb" }, instagram: { accountId: "acc_ig" }, linkedin: { accountId: "acc_li", linkedinPageId: "page_1" } },
  });
  id = business.id;
  assert.deepEqual((await postChannels("ws_p", id)).map((channel) => channel.id).sort(), ["acc_fb", "acc_li"]);
  await changeBusinessRecord("ws_p", id, (target) => { target.google = { accountId: "z1", name: "Saffron Table" }; });
  assert.deepEqual((await postChannels("ws_p", id)).map((channel) => channel.id).sort(), ["acc_fb", "acc_li", "google"]);
});

test("the AI drafts in the persona's voice, about the idea given", async () => {
  assert.deepEqual(await draftBusinessPost("ws_p", id, { idea: "weekend thali", apps: ["facebook"] }), { text: "Weekend thali is back." });
  const prompt = draftPostPrompt({ business: { name: "Saffron Table", type: "restaurant", profile: {} }, apps: ["x"] });
  assert.match(prompt, /under 280 characters/);
  assert.match(prompt, /about a dish/);
});

test("sending: Publishing posts for accounts, an update for Google, with the LinkedIn Page", async () => {
  const at = new Date(Date.now() + 3_600_000).toISOString();
  const { results, scheduledAt } = await publishBusinessPost(owner, id, { text: "Fresh dosa today.", channels: ["acc_fb", "acc_li", "google"], scheduledAt: at, google: { action: "ORDER", url: "https://x.in" } });
  assert.equal(scheduledAt, at);
  assert.ok(results.every((result) => result.ok));
  assert.deepEqual(sent.uploads.map((upload) => [upload.accountId, upload.postFormat, upload.scheduledAt]), [["acc_fb", "text", at], ["acc_li", "text", at]]);
  assert.deepEqual(sent.uploads.find((upload) => upload.accountId === "acc_li").linkedinTarget, { id: "page_1", name: "Saffron Table" });
  assert.equal(new Set(sent.uploads.map((upload) => upload.sourceSubmissionId)).size, 2);
  assert.deepEqual(sent.google[0], { text: "Fresh dosa today.", action: "ORDER", url: "https://x.in", scheduledFor: at });
});

test("sending is checked first", async () => {
  await assert.rejects(publishBusinessPost(owner, id, { text: " ", channels: ["acc_fb"] }), /Write the post/);
  await assert.rejects(publishBusinessPost(owner, id, { text: "Hi", channels: [] }), /Choose where/);
  await assert.rejects(publishBusinessPost(owner, id, { text: "Hi", channels: ["acc_ig"] }), /isn't this persona's/);
  await assert.rejects(publishBusinessPost(owner, id, { text: "x".repeat(1600), channels: ["acc_li", "google"] }), /too long for Saffron Table \(at most 1500/);
  await assert.rejects(publishBusinessPost(owner, id, { text: "Hi", channels: ["acc_fb"], scheduledAt: new Date(Date.now() - 1000).toISOString() }), /in the future/);
});
