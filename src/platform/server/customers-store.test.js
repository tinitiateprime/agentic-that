import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

process.env.DATA_STORE = "json";
process.env.BUSINESSES_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), "customers-store-"));

const { businessesTestHooks, changeBusinessRecord, createBusiness } = await import("./businesses-store.js");
const { customersOverview, customersTestHooks, draftCustomerReply, markCustomerDone, sendCustomerReply } = await import("./customers-store.js");
const { commentsForBusiness, fallbackReply, firstNameOf, sortWaiting } = await import("../personas/customers-model.js");

const sent = [];
businessesTestHooks.use({ personas: async () => [], accounts: async () => [{ id: "account_ig", platform: "instagram" }], calendar: async () => ({ people: [], posts: [] }) });
customersTestHooks.use({
  google: async () => ({
    location: { reviewUrl: "https://g.page/r/x/review" },
    reviews: {
      rating: 4.2,
      count: 7,
      items: [
        { id: "r_happy", author: "Priya S", rating: 5, comment: "Best dosa!", at: "2026-12-01T10:00:00Z", reply: null },
        { id: "r_sad", author: "Ravi", rating: 1, comment: "Cold food", at: "2026-12-03T10:00:00Z", reply: null },
        { id: "r_done", author: "Meena", rating: 5, comment: "Lovely", at: "2026-11-20T10:00:00Z", reply: { comment: "Thank you Meena!" } },
      ],
    },
    notes: [],
  }),
  inbox: async () => ({
    items: [
      { id: "c1", platform: "instagram", kind: "comment", authorName: "@foodie", body: "Open on Sunday?", permalink: "https://instagram.com/p/1", receivedAt: "2026-12-02T10:00:00Z", status: "open", view: "open", source: "instagram:account_ig", reply: { ready: true } },
      { id: "c2", platform: "facebook", kind: "comment", authorName: "Sam", body: "Nice", receivedAt: "2026-12-02T11:00:00Z", status: "done", view: "done", source: "facebook:account_fb", reply: { ready: true } },
    ],
  }),
  replyToReview: async (_principal, _businessId, reviewId, text) => { sent.push(["review", reviewId, text]); },
  sendComment: async (_principal, input) => { sent.push(["comment", input.id, input.text]); },
  markDone: async (_principal, input) => { sent.push(["done", input.id]); },
  ai: async () => ({ reply: "Thank you, Priya! See you soon." }),
});

const owner = { workspaceId: "ws_c", userId: "u_1" };
let id;

test("one list of what's waiting: the unhappy review first, then oldest first; answered apart", async () => {
  const { business } = await createBusiness(owner, { name: "Saffron Table", type: "restaurant", accounts: { instagram: { accountId: "account_ig" } } });
  id = business.id;
  await changeBusinessRecord("ws_c", id, (target) => { target.google = { accountId: "z1", name: "Saffron Table" }; });
  const overview = await customersOverview(owner, id);
  assert.deepEqual(overview.waiting.map((item) => item.id), ["review:r_sad", "review:r_happy", "comment:c1"]);
  assert.deepEqual(overview.answered.map((item) => item.reply), ["Thank you Meena!"]);
  assert.deepEqual(overview.summary, { waiting: 3, rating: 4.2, reviewCount: 7 });
  assert.equal(overview.inboxAvailable, true);
  assert.deepEqual(overview.suggestions.map((item) => item.id), ["low", "ask", "thanks"]);
  assert.match(overview.suggestions[1].message, /https:\/\/g\.page\/r\/x\/review/);
});

test("replies are drafted in the voice, or plainly when the AI is busy", async () => {
  assert.deepEqual(await draftCustomerReply("ws_c", id, { kind: "review", author: "Priya S", text: "Best dosa!", rating: 5 }), { reply: "Thank you, Priya! See you soon.", fromAi: true });
  customersTestHooks.use({ ai: async () => { throw new Error("busy"); } });
  const sad = await draftCustomerReply("ws_c", id, { kind: "review", author: "Ravi", text: "Cold food", rating: 1 });
  assert.equal(sad.fromAi, false);
  assert.match(sad.reply, /^Ravi, we're sorry/);
  const question = await draftCustomerReply("ws_c", id, { kind: "comment", author: "@foodie", text: "Open on Sunday?" });
  assert.match(question.reply, /^Thanks for asking!/);
});

test("sending goes to Google or the app, only for this business's items", async () => {
  await sendCustomerReply(owner, id, { id: "review:r_happy", text: "Thank you!" });
  await sendCustomerReply(owner, id, { id: "comment:c1", text: "Yes, 7 to 10!" });
  await markCustomerDone(owner, id, { id: "comment:c1" });
  assert.deepEqual(sent, [["review", "r_happy", "Thank you!"], ["comment", "c1", "Yes, 7 to 10!"], ["done", "c1"]]);
  await assert.rejects(sendCustomerReply(owner, id, { id: "comment:c2", text: "Hi" }), /isn't waiting/);
  await assert.rejects(sendCustomerReply(owner, id, { id: "review:r_happy", text: " " }), /Write the reply/);
  await assert.rejects(markCustomerDone(owner, id, { id: "review:r_sad" }), /answer a review/);
});

test("comments belong to a business by account once there are several", () => {
  const rows = [{ source: "instagram:account_a" }, { source: "instagram:account_b" }, { source: "scrape:profile" }];
  assert.equal(commentsForBusiness(rows, { accounts: {} }, 1).length, 3);
  assert.deepEqual(commentsForBusiness(rows, { accounts: { instagram: { accountId: "account_a" } } }, 2), [rows[0]]);
  assert.equal(firstNameOf("A Google user"), "");
  assert.equal(firstNameOf("priya sharma"), "Priya");
  assert.equal(firstNameOf("tintiatekaushik"), "");
  assert.equal(firstNameOf("foodie_92"), "");
  assert.equal(firstNameOf("Meena"), "Meena");
  assert.match(fallbackReply({ name: "X", profile: {} }, { kind: "comment", author: "foodie_92", rating: null, text: "Love it" }), /^Thank you so much! That means a lot to all of us at X\.$/);
  assert.deepEqual(sortWaiting([{ id: "b", rating: 5, at: "2" }, { id: "a", rating: null, at: "1" }, { id: "c", rating: 2, at: "3" }]).map((item) => item.id), ["c", "a", "b"]);
  assert.match(fallbackReply({ name: "X", profile: { whatsapp: "+91 98450 12345" } }, { author: "Sam", rating: 2, text: "Bad" }), /WhatsApp at \+91 98450 12345/);
});
