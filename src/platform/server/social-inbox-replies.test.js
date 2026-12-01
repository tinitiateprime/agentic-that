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
