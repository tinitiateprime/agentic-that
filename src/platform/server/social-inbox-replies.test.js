import assert from "node:assert/strict";
import test from "node:test";
import { replyAccountFor, replyReadiness } from "./social-inbox-replies.js";

const now = Date.parse("2026-12-01T10:00:00Z");
const account = (id, platform, extra = {}) => ({
  id, platform, handle: id, display_name: "", enabled: true, credential_configured: true,
  device_id: "companion_1", device_version: "2.17.0", device_seen_at: "2026-12-01T09:58:00Z", ...extra,
});

test("the reply goes from the account the comment came in on", () => {
  const accounts = [account("account_a", "youtube"), account("account_b", "youtube"), account("account_c", "x")];
  assert.equal(replyAccountFor({ platform: "youtube", source: "youtube:account_b" }, accounts)?.id, "account_b");
  // Collected by an account that's gone: no guessing.
  assert.equal(replyAccountFor({ platform: "youtube", source: "youtube:account_gone" }, accounts), null);
  // From the nightly update: only when the company has one account on that app.
  assert.equal(replyAccountFor({ platform: "x", source: "automatic-update" }, accounts)?.id, "account_c");
  assert.equal(replyAccountFor({ platform: "youtube", source: "automatic-update" }, accounts), null);
});

test("a reply can be sent only from a signed-in account on Companion 2.17.0 or later", () => {
  const item = { platform: "instagram", permalink: "https://www.instagram.com/p/x/c/1/" };
  assert.deepEqual(replyReadiness(item, account("account_a", "instagram"), now), { ready: true, accountName: "account_a", online: true });
  assert.equal(replyReadiness(item, account("account_a", "instagram", { device_seen_at: "2026-12-01T08:00:00Z" }), now).online, false);
  assert.match(replyReadiness(item, account("account_a", "instagram", { credential_configured: false }), now).reason, /signed out/);
  assert.match(replyReadiness(item, account("account_a", "instagram", { device_version: "2.16.5" }), now).reason, /2\.17\.0/);
  assert.match(replyReadiness(item, account("account_a", "instagram", { device_id: null }), now).reason, /isn't on a Companion/);
  assert.match(replyReadiness(item, null, now).reason, /which Instagram account/);
  assert.match(replyReadiness({ ...item, permalink: "" }, account("account_a", "instagram"), now).reason, /no link/);
});

test("when the account isn't known and there are several, the person chooses, and only from that app", async () => {
  const { replyChoices, chosenReplyAccount } = await import("./social-inbox-replies.js");
  const accounts = [account("account_n", "instagram"), account("account_v", "instagram", { device_version: "2.16.5" }), account("account_x", "x")];
  const nightly = { platform: "instagram", source: "automatic-update", permalink: "https://www.instagram.com/p/x/" };
  const choices = replyChoices(nightly, accounts, now);
  assert.deepEqual(choices.map((choice) => [choice.accountId, choice.ready]), [["account_n", true], ["account_v", false]]);
  assert.equal(chosenReplyAccount(nightly, accounts, "account_n")?.id, "account_n");
  assert.equal(chosenReplyAccount(nightly, accounts, "account_x"), null);
  // A comment collected by an account replies from that account; a choice can't change it.
  const collected = { ...nightly, source: "instagram:account_n" };
  assert.equal(replyChoices(collected, accounts, now), null);
  assert.equal(chosenReplyAccount(collected, accounts, "account_v")?.id, "account_n");
});
