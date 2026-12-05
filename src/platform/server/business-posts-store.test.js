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

test("channels: its own accounts and Google; Instagram only with a photo or video", async () => {
  const { business } = await createBusiness(owner, {
    name: "Saffron Table",
    type: "restaurant",
    accounts: { facebook: { accountId: "acc_fb" }, instagram: { accountId: "acc_ig" }, linkedin: { accountId: "acc_li", linkedinPageId: "page_1" } },
  });
  id = business.id;
  assert.deepEqual((await postChannels("ws_p", id)).map((channel) => [channel.id, channel.needs || ""]).sort(), [["acc_fb", ""], ["acc_ig", "media"], ["acc_li", ""]]);
  await changeBusinessRecord("ws_p", id, (target) => { target.google = { accountId: "z1", name: "Saffron Table" }; });
  assert.deepEqual((await postChannels("ws_p", id)).map((channel) => channel.id).sort(), ["acc_fb", "acc_ig", "acc_li", "google"]);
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
  await assert.rejects(publishBusinessPost(owner, id, { text: "Hi", channels: ["acc_other"] }), /isn't this persona's/);
  await assert.rejects(publishBusinessPost(owner, id, { text: "Hi", channels: ["acc_ig"] }), /Add a photo or video to post on Instagram/);
  await assert.rejects(publishBusinessPost(owner, id, { text: "Hi", channels: ["acc_ig"], media: { stagedUploadId: "stage_1", kind: "photo" } }), /yours to post/);
  await assert.rejects(publishBusinessPost(owner, id, { text: "x".repeat(1600), channels: ["acc_li", "google"] }), /too long for Saffron Table \(at most 1500/);
  await assert.rejects(publishBusinessPost(owner, id, { text: "Hi", channels: ["acc_fb"], scheduledAt: new Date(Date.now() - 1000).toISOString() }), /in the future/);
});

test("ideas for this week: from the AI, or plain ones from the business when it's busy", async () => {
  const { postIdeas } = await import("./business-posts-store.js");
  businessPostsTestHooks.use({ ai: async (prompt) => {
    assert.match(prompt, /Suggest 3 social media post ideas/);
    return { ideas: [{ title: "Weekend thali is back", why: "Weekends are busy", day: "Fri", app: "facebook", brief: "Thali post" }, { title: "", why: "x" }] };
  } });
  const fromAi = await postIdeas("ws_p", id);
  assert.equal(fromAi.fromAi, true);
  assert.deepEqual(fromAi.ideas.map((idea) => idea.title), ["Weekend thali is back"]);

  businessPostsTestHooks.use({ ai: async () => { throw new Error("busy"); } });
  const plain = await postIdeas("ws_p", id, { skip: ["Dish of the day"] });
  assert.equal(plain.fromAi, false);
  assert.equal(plain.ideas.length, 3);
  assert.ok(plain.ideas.every((idea) => idea.title !== "Dish of the day" && idea.why && idea.day));
});

test("video scripts need the avatar, and fall back to a plain script", async () => {
  const { writeVideoScript } = await import("./business-posts-store.js");
  const { setBusinessAvatar, clearBusinessAvatar } = await import("./businesses-store.js");
  await assert.rejects(writeVideoScript("ws_p", id, { idea: "Weekend thali" }), /Create the AI avatar first/);
  const stopped = [];
  businessesTestHooks.use({ personas: async () => [{ id: "p_avatar", name: "Asha" }], stopPosting: async (_principal, personaId) => { stopped.push(personaId); } });
  const { business } = await setBusinessAvatar(owner, id, "p_avatar");
  assert.deepEqual(stopped, ["p_avatar"], "the avatar never posts by itself");
  assert.equal(business.avatar.name, "Asha");
  await assert.rejects(setBusinessAvatar(owner, id, "p_gone"), /doesn't exist/);

  businessPostsTestHooks.use({ ai: async () => ({ title: "Thali time", script: "Hi, I'm Asha from Saffron Table. Our weekend thali is back.", caption: "Weekend thali" }) });
  const written = await writeVideoScript("ws_p", id, { idea: "Weekend thali" });
  assert.equal(written.fromAi, true);
  assert.match(written.script.script, /I'm Asha/);
  businessPostsTestHooks.use({ ai: async () => { throw new Error("busy"); } });
  const plain = await writeVideoScript("ws_p", id, { idea: "Weekend thali" });
  assert.match(plain.script.script, /^Hi, I'm Asha from Saffron Table\. Today it's all about Weekend thali\./);
  assert.equal((await clearBusinessAvatar(owner, id)).business.avatar, null);
});

test("a photo goes with the post to its accounts (Instagram too); Google gets the words", async () => {
  sent.uploads.length = 0;
  sent.google.length = 0;
  const finished = [];
  businessPostsTestHooks.use({
    finishMedia: async (_principal, stagedUploadId) => {
      finished.push(stagedUploadId);
      return { originalName: "dosa.jpg", fileName: "f_dosa.jpg", mimeType: "image/jpeg", size: 1234, extension: ".jpg", url: "", artifact: { key: "a" }, previewArtifact: null };
    },
  });
  const { results } = await publishBusinessPost(owner, id, {
    text: "Fresh dosa today.",
    channels: ["acc_ig", "acc_fb", "google"],
    media: { stagedUploadId: "stage_1", kind: "photo", rightsConfirmed: true },
  });
  assert.ok(results.every((result) => result.ok));
  assert.deepEqual(finished, ["stage_1"]);
  assert.deepEqual(sent.uploads.map((upload) => [upload.accountId, upload.postFormat, upload.fileName, upload.rightsConfirmed]), [["acc_ig", undefined, "f_dosa.jpg", true], ["acc_fb", undefined, "f_dosa.jpg", true]]);
  assert.equal(sent.google[0].text, "Fresh dosa today.");
});
