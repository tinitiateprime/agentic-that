import assert from "node:assert/strict";
import test from "node:test";
import { compareVersions, outdatedCompanions } from "./companion-updates.js";

test("versions compare by number, not text", () => {
  assert.equal(compareVersions("2.8.8", "2.16.2"), -1);
  assert.equal(compareVersions("2.16.2", "2.16.2"), 0);
  assert.equal(compareVersions("v2.16.3", "2.16.2"), 1);
  assert.equal(compareVersions("2.16.2-qa.1", "2.16.2"), 0);
  assert.equal(compareVersions("", "2.16.2"), 0);
});

test("only recent Companions behind the newest release are listed, oldest first", () => {
  const now = Date.parse("2026-11-30T08:00:00Z");
  const seen = (hoursAgo) => new Date(now - hoursAgo * 3600000).toISOString();
  const devices = [
    { id: "a", label: "Office PC", version: "2.16.2", last_seen_at: seen(1) },
    { id: "b", label: "Laptop", version: "2.8.8", last_seen_at: seen(2) },
    { id: "c", label: "", version: "2.16.1", last_seen_at: seen(3) },
    { id: "d", label: "Old desk", version: "2.1.32", last_seen_at: seen(24 * 30) },
    { id: "e", label: "Removed", version: "2.1.0", last_seen_at: seen(1), revoked_at: seen(1) },
    { id: "f", label: "Unknown", version: null, last_seen_at: seen(1) },
  ];
  const outdated = outdatedCompanions(devices, "2.16.2", now);
  assert.deepEqual(outdated.map((device) => [device.id, device.behind]), [["b", "major"], ["c", "patch"]]);
  assert.equal(outdated[1].label, "Workspace Companion");
  assert.deepEqual(outdatedCompanions(devices, "", now), []);
});

test("only real check failures are account problems", async () => {
  const { accountProblems } = await import("./companion-updates.js");
  const rows = [
    { account_id: "a1", platform: "facebook", status: "failed", display_name: "FB02", error: { code: "post_window_failed", step: "post_window", message: "Facebook's post window didn't open: …" }, completed_at: "2026-11-30T08:00:00Z" },
    { account_id: "a2", platform: "x", status: "success", handle: "x2" },
    { account_id: "a3", platform: "linkedin", status: "failed", handle: "L01", error: { code: "account_busy", message: "already busy" } },
    { account_id: "a4", platform: "instagram", status: "failed", handle: "I01", error: { code: "login_required", step: "signed_in", message: "Instagram isn't signed in…" } },
    { account_id: "a5", platform: "youtube", status: "running", handle: "yt" },
  ];
  const problems = accountProblems(rows);
  assert.deepEqual(problems.map((problem) => [problem.accountId, problem.platformLabel, problem.account, problem.step]), [
    ["a1", "Facebook", "FB02", "post_window"],
    ["a4", "Instagram", "I01", "signed_in"],
  ]);
});
