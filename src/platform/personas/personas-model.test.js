import assert from "node:assert/strict";
import test from "node:test";
import {
  addRows,
  applyReconcileResults,
  applyRowEdits,
  deleteRows,
  newPersona,
  personaView,
  planReconcile,
  releaseHolds,
  updatePersonaSettings,
} from "./personas-model.js";

const NOW = Date.parse("2026-12-01T00:00:00.000Z");
const accounts = new Map([
  ["acc_li", { id: "acc_li", platform: "linkedin", enabled: true }],
  ["acc_x", { id: "acc_x", platform: "x", enabled: true }],
  ["acc_x2", { id: "acc_x2", platform: "x", enabled: true }],
]);

function persona(overrides = {}) {
  return newPersona({
    name: "Placement Coach",
    skill: "# Placement Coach",
    timeZone: "UTC",
    cadence: { linkedin: { perWeek: 5, times: ["09:30"] } },
    accounts: { linkedin: { accountId: "acc_li" }, x: "acc_x" },
    holdFirstWeek: false,
    pictureApps: [],
    ...overrides,
  }, { userId: "user_1", now: NOW });
}

test("a new persona needs a name and a skill, and holds its first week unless told not to", () => {
  assert.throws(() => newPersona({ name: "", skill: "x" }, { now: NOW }), /name/);
  assert.throws(() => newPersona({ name: "A", skill: " " }, { now: NOW }), /skill/);
  const held = newPersona({ name: "A", skill: "x", timeZone: "Nowhere/Land" }, { now: NOW });
  assert.equal(held.holdUntil, "2026-12-08T00:00:00.000Z");
  assert.equal(held.timeZone, "UTC");
  assert.equal(persona().holdUntil, null);
  assert.deepEqual(persona().accounts, { linkedin: { accountId: "acc_li" }, x: { accountId: "acc_x" } });
});

test("settings change only where given", () => {
  const item = persona();
  updatePersonaSettings(item, { skill: "# New", cadence: { x: { perWeek: 3, times: ["6:30 PM"] } } }, { now: NOW + 1000 });
  assert.equal(item.name, "Placement Coach");
  assert.equal(item.skill, "# New");
  assert.equal(item.skillUpdatedAt, "2026-12-01T00:00:01.000Z");
  assert.deepEqual(item.cadence, { x: { perWeek: 3, times: ["18:30"] } });
});

test("rows added during the first week are held", () => {
  const item = persona({ holdFirstWeek: true });
  const [row] = addRows(item, [{ date: "2026-12-02", time: "09:30", app: "LinkedIn", text: "Hello" }], { now: NOW, source: "sheet" });
  assert.equal(row.app, "linkedin");
  assert.equal(row.hold, true);
  assert.equal(releaseHolds(item, { now: NOW }), 1);
  assert.equal(item.holdUntil, null);
  assert.equal(item.rows[0].hold, false);
});

test("an AI row takes its app's version of the idea", () => {
  const item = persona();
  const [row] = addRows(item, [{ date: "2026-12-02", time: "09:30", app: "x", source: "ai", versions: { linkedin: "Long post", x: "Short post" } }], { now: NOW });
  assert.equal(row.text, "Short post");
  assert.equal(row.source, "ai");
});

test("changing the app switches to that app's version, or asks the AI again", () => {
  const item = persona();
  const [withVersion, withoutVersion, custom] = addRows(item, [
    { date: "2026-12-02", time: "09:30", app: "linkedin", source: "ai", versions: { linkedin: "Long", x: "Short" } },
    { date: "2026-12-03", time: "09:30", app: "linkedin", source: "ai", versions: { linkedin: "Long only" } },
    { date: "2026-12-04", time: "09:30", app: "linkedin", text: "My own words" },
  ], { now: NOW });
  applyRowEdits(item, [
    { id: withVersion.id, fields: { app: "X" } },
    { id: withoutVersion.id, fields: { app: "x" } },
    { id: custom.id, fields: { app: "x" } },
  ], { now: NOW + 1 });
  assert.equal(withVersion.text, "Short");
  assert.equal(withoutVersion.text, "");
  assert.equal(custom.text, "My own words");
});

test("newest edit wins between the sheet and the website", () => {
  const item = persona();
  const [row] = addRows(item, [{ date: "2026-12-02", time: "09:30", app: "linkedin", text: "Hi" }], { now: NOW });
  const sheetWrittenAt = new Date(NOW + 1_000).toISOString();
  // Changed on the website after the sheet was written...
  applyRowEdits(item, [{ id: row.id, fields: { time: "11:00" } }], { now: NOW + 5_000 });
  // ...an older sheet edit loses, a newer one wins.
  const older = applyRowEdits(item, [{ id: row.id, fields: { time: "10:00" } }], { now: NOW + 9_000, editedAt: NOW + 3_000, baseWrittenAt: sheetWrittenAt });
  assert.equal(older[0].result, "newer-on-website");
  assert.equal(row.time, "11:00");
  const newer = applyRowEdits(item, [{ id: row.id, fields: { time: "12:00" } }], { now: NOW + 9_000, editedAt: NOW + 8_000, baseWrittenAt: sheetWrittenAt });
  assert.equal(newer[0].result, "applied");
  assert.equal(row.time, "12:00");
});

test("posted rows don't change; unreadable values are kept as typed", () => {
  const item = persona();
  const [posted, open] = addRows(item, [
    { date: "2026-12-02", time: "09:30", app: "linkedin", text: "A" },
    { date: "2026-12-03", time: "09:30", app: "linkedin", text: "B" },
  ], { now: NOW });
  const outcomes = applyRowEdits(item, [
    { id: posted.id, fields: { time: "10:00" } },
    { id: open.id, fields: { date: "31-31-2026", app: "TikTok" } },
    { id: "row_gone", fields: { time: "10:00" } },
  ], { now: NOW + 1, lockedRowIds: new Set([posted.id]) });
  assert.deepEqual(outcomes.map((item) => item.result), ["locked", "applied", "missing"]);
  assert.equal(posted.time, "09:30");
  assert.match(posted.note, /Already posted/);
  assert.equal(open.date, "31-31-2026");
  assert.equal(open.app, "TikTok");
  const view = personaView(item, { accountsById: accounts, now: NOW });
  assert.equal(view.rows.find((row) => row.id === open.id).status, "⚠ Date not readable");
});

test("the plan schedules ready rows and leaves the rest", () => {
  const item = persona();
  const rows = addRows(item, [
    { date: "2026-12-02", time: "09:30", app: "linkedin", text: "Ready" },
    { date: "2026-12-02", time: "18:30", app: "facebook", text: "No account" },
    { date: "2026-12-03", time: "09:30", app: "linkedin", text: "" },
    { date: "2026-12-04", time: "09:30", app: "linkedin", text: "Held", hold: true },
    { date: "2026-11-30", time: "09:30", app: "linkedin", text: "Past" },
  ], { now: NOW });
  const actions = planReconcile(item, { uploadsById: new Map(), accountsById: accounts, now: NOW });
  assert.deepEqual(actions, [{
    type: "create",
    rowId: rows[0].id,
    input: { accountId: "acc_li", linkedinPageId: null, caption: "Ready", scheduledAt: "2026-12-02T09:30:00.000Z" },
  }]);
  const view = personaView(item, { accountsById: accounts, now: NOW });
  assert.deepEqual(view.rows.map((row) => row.status), ["⚠ Time has passed", "Scheduling…", "⚠ No Facebook account yet", "Waiting for AI", "Hold"]);
  assert.deepEqual(view.missingApps, []);
});

test("the plan updates, replaces, removes and detaches scheduled posts", () => {
  const item = persona();
  const [moved, switched, held, removed, posted, deleted] = addRows(item, [
    { date: "2026-12-02", time: "09:30", app: "linkedin", text: "Moved" },
    { date: "2026-12-03", time: "09:30", app: "x", text: "Switched" },
    { date: "2026-12-04", time: "09:30", app: "linkedin", text: "Held" },
    { date: "2026-12-05", time: "09:30", app: "linkedin", text: "Removed" },
    { date: "2026-12-06", time: "09:30", app: "linkedin", text: "Posted" },
    { date: "2026-12-07", time: "09:30", app: "linkedin", text: "Deleted" },
  ], { now: NOW });
  const uploads = new Map([
    ["up_moved", { id: "up_moved", status: "queued", accountId: "acc_li", caption: "Moved", scheduledAt: "2026-12-02T08:00:00.000Z" }],
    ["up_switched", { id: "up_switched", status: "queued", accountId: "acc_x2", caption: "Switched", scheduledAt: "2026-12-03T09:30:00.000Z" }],
    ["up_held", { id: "up_held", status: "queued", accountId: "acc_li", caption: "Held", scheduledAt: "2026-12-04T09:30:00.000Z" }],
    ["up_posted", { id: "up_posted", status: "posted", accountId: "acc_li", caption: "Posted", scheduledAt: "2026-12-06T09:30:00.000Z", postUrl: "https://www.linkedin.com/feed/update/1" }],
    ["up_deleted", { id: "up_deleted", status: "queued", accountId: "acc_li", caption: "Deleted", scheduledAt: "2026-12-07T09:30:00.000Z" }],
  ]);
  moved.uploadId = "up_moved";
  switched.uploadId = "up_switched";
  held.uploadId = "up_held";
  held.hold = true;
  removed.uploadId = "up_removed";
  posted.uploadId = "up_posted";
  deleted.uploadId = "up_deleted";
  deleteRows(item, [deleted.id], { now: NOW });
  const actions = planReconcile(item, { uploadsById: uploads, accountsById: accounts, now: NOW });
  assert.deepEqual(actions.map((action) => [action.type, action.rowId]), [
    ["update", moved.id],
    ["replace", switched.id],
    ["delete", held.id],
    ["detach", removed.id],
    ["delete", deleted.id],
  ]);
  assert.deepEqual(actions[0].input, { caption: "Moved", scheduledAt: "2026-12-02T09:30:00.000Z" });
  assert.equal(actions[4].then, "drop");

  applyReconcileResults(item, [
    { rowId: held.id, uploadId: null },
    { rowId: removed.id, detached: true },
    { rowId: deleted.id, drop: true },
  ], { uploadsById: uploads, now: NOW });
  assert.equal(held.uploadId, null);
  assert.equal(removed.hold, true);
  assert.match(removed.note, /Removed in Publishing/);
  assert.equal(item.rows.some((row) => row.id === deleted.id), false);
  assert.deepEqual(item.history, ["Posted"]);
  const view = personaView(item, { uploadsById: uploads, accountsById: accounts, now: NOW });
  const postedRow = view.rows.find((row) => row.id === posted.id);
  assert.equal(postedRow.status, "Posted");
  assert.equal(postedRow.link, "https://www.linkedin.com/feed/update/1");
  assert.equal(postedRow.locked, true);
});

test("published rows leave the schedule after 30 days but stay in the history", () => {
  const item = persona();
  const [old] = addRows(item, [{ date: "2026-12-02", time: "09:30", app: "linkedin", text: "Old one" }], { now: NOW });
  old.uploadId = "up_old";
  const uploads = new Map([["up_old", { id: "up_old", status: "posted" }]]);
  applyReconcileResults(item, [], { uploadsById: uploads, now: Date.parse("2027-01-10T00:00:00.000Z") });
  assert.equal(item.rows.length, 0);
  assert.deepEqual(item.history, ["Old one"]);
});

test("planned posts on picture apps wait for a picture card; X goes as text", async () => {
  const { addLibraryMedia, setRowPicture, requestRowPicture, failRowPicture } = await import("./personas-model.js");
  const item = persona({ pictureApps: ["linkedin", "facebook"], accounts: { linkedin: { accountId: "acc_li" }, x: { accountId: "acc_x" }, instagram: { accountId: "acc_ig" } } });
  const allAccounts = new Map([...accounts, ["acc_ig", { id: "acc_ig", platform: "instagram", enabled: true }]]);
  const [li, x, ig] = addRows(item, [
    { date: "2026-12-02", time: "09:30", app: "linkedin", text: "Post", source: "ai" },
    { date: "2026-12-02", time: "18:30", app: "x", text: "Post", source: "ai" },
    { date: "2026-12-02", time: "19:00", app: "instagram", text: "Caption", source: "ai" },
  ], { now: NOW });
  assert.deepEqual([li.pictureMode, x.pictureMode, ig.pictureMode], ["card", "none", "card"]);
  let view = personaView(item, { accountsById: allAccounts, now: NOW });
  assert.deepEqual(view.rows.map((row) => row.status), ["Making its picture…", "Scheduling…", "Making its picture…"]);
  assert.deepEqual(planReconcile(item, { uploadsById: new Map(), accountsById: allAccounts, now: NOW }).map((action) => action.rowId), [x.id]);

  // The card arrives: the post can go, with its picture.
  const artifact = { bucket: "b", path: "ws/card.png", fileName: "card.png" };
  addLibraryMedia(item, { name: "Card.png", kind: "photo", fileName: "media_card.png", mimeType: "image/png", size: 10, artifact });
  setRowPicture(item, li.id, { fileName: "media_card.png", mode: "card" }, { now: NOW });
  const create = planReconcile(item, { uploadsById: new Map(), accountsById: allAccounts, now: NOW }).find((action) => action.rowId === li.id);
  assert.deepEqual(create.input.media.artifact, artifact);
  view = personaView(item, { accountsById: allAccounts, now: NOW });
  assert.equal(view.rows[0].media.url, `/api/personas/${item.id}/media/media_card.png`);
  assert.equal(JSON.stringify(view).includes("ws/card.png"), false, "storage paths never leave the server");

  // Your own picture asks the AI to rewrite the caption; removing it on LinkedIn means text only.
  addLibraryMedia(item, { name: "me.jpg", kind: "photo", fileName: "media_me.jpg", mimeType: "image/jpeg", size: 10, artifact });
  setRowPicture(item, li.id, { fileName: "media_me.jpg", mode: "own", recaption: true }, { now: NOW });
  assert.equal(li.captionFromPicture, true);
  applyRowEdits(item, [{ id: li.id, fields: { text: "New caption" }, captioned: true }], { now: NOW + 1 });
  assert.equal(li.captionFromPicture, false);
  setRowPicture(item, li.id, { fileName: null }, { now: NOW });
  assert.deepEqual([li.media, li.pictureMode], [null, "none"]);
  // Instagram can't go without: removing its picture makes a card instead.
  setRowPicture(item, ig.id, { fileName: "media_me.jpg" }, { now: NOW });
  setRowPicture(item, ig.id, { fileName: null }, { now: NOW });
  assert.equal(ig.pictureMode, "card");
  assert.throws(() => setRowPicture(item, ig.id, { fileName: "not-stored.jpg" }), /isn't stored/);

  // An AI picture is asked for; if it fails, the post says why and falls back to a card.
  requestRowPicture(item, x.id, "ai", { now: NOW });
  assert.deepEqual([x.pictureRequest.kind, x.pictureMode], ["ai", "ai"]);
  failRowPicture(item, x.id, "ChatGPT's image limit is used up for today.", { now: NOW });
  assert.deepEqual([x.pictureRequest, x.pictureMode, x.note], [null, "card", "ChatGPT's image limit is used up for today."]);
});

test("a stored photo is used by reference, and turning pictures off for an app frees its posts", () => {
  const item = persona({ pictureApps: ["facebook"] });
  item.library = { "media_a.jpg": { name: "a.jpg", kind: "photo", fileName: "media_a.jpg", mimeType: "image/jpeg", size: 5, artifact: { path: "x" }, sha256: "f".repeat(64) } };
  const [withRef, forged] = addRows(item, [
    { date: "2026-12-02", time: "19:00", app: "instagram", source: "media", mediaRef: "media_a.jpg" },
    { date: "2026-12-03", time: "19:00", app: "instagram", source: "media", mediaRef: "missing.jpg", media: { name: "b.jpg", fileName: "persona-b.jpg", artifact: { path: "other-workspace" } } },
  ], { now: NOW });
  assert.deepEqual([withRef.media.fileName, withRef.pictureMode], ["media_a.jpg", "own"]);
  assert.equal(forged.media.artifact, undefined, "a sender can't point at stored files");
  assert.deepEqual(item.mediaSeen, ["f".repeat(64)]);
  const [facebook] = addRows(item, [{ date: "2026-12-04", time: "13:00", app: "facebook", text: "x" }], { now: NOW });
  assert.equal(facebook.pictureMode, "card");
  updatePersonaSettings(item, { pictureApps: ["linkedin"] }, { now: NOW });
  assert.deepEqual(item.pictureApps, ["instagram", "youtube", "linkedin"]);
  assert.equal(facebook.pictureMode, "none");
});
