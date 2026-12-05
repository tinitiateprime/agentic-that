import assert from "node:assert/strict";
import test from "node:test";
import {
  accountLabels,
  applySheetResults,
  columnLetter,
  driveFileId,
  mapHeader,
  planSheet,
  readSheetRows,
  rowStatus,
  rowsFromExcel,
  sheetCounts,
  SHEET_HEADERS,
  sheetLocale,
} from "./sheet-model.js";

const NOW = Date.parse("2026-12-01T00:00:00.000Z");
const accounts = [
  { id: "acc_ig", platform: "instagram", enabled: true, displayName: "Saffron Table", handle: "saffrontable" },
  { id: "acc_x", platform: "x", enabled: true, displayName: "Saffron Table", handle: "saffron" },
  { id: "acc_li", platform: "linkedin", enabled: true, displayName: "Arjun Menon" },
  { id: "acc_off", platform: "facebook", enabled: false, displayName: "Old Page" },
];
// Date, Time, App, Account, Who, Post text, Media, Title, Kind, Ready, Status, Post link, Row ID
const row = (overrides = {}) => {
  const values = { date: "2026-12-05", time: "09:30", app: "X", account: "Saffron Table (X)", who: "", text: "Biryani Friday", media: "", title: "", kind: "", ready: true, status: "", link: "", rowId: "", ...overrides };
  return [values.date, values.time, values.app, values.account, values.who, values.text, values.media, values.title, values.kind, values.ready, values.status, values.link, values.rowId];
};
let counter = 0;
const ids = () => `r${String(++counter).padStart(8, "0")}`;
const read = (rows, options = {}) => readSheetRows([SHEET_HEADERS, ...rows], { accounts, timeZone: "Asia/Kolkata", now: NOW, newId: ids, ...options });

test("columns are found by their headings, in any order", () => {
  assert.equal(columnLetter(0), "A");
  assert.equal(columnLetter(11), "L");
  assert.equal(columnLetter(26), "AA");
  const columns = mapHeader(["Caption", "Platform", "Date", "Time", "Account", "Ready", "Status", "Post link", "Row ID"]);
  assert.equal(columns.text, 0);
  assert.equal(columns.app, 1);
  assert.equal(columns.date, 2);
  const missing = readSheetRows([["Date", "Time", "Account"]], { accounts });
  assert.match(missing.problem, /missing the "Post text", "Ready", "Status", "Post link", "Row ID" columns/);
});

test("each account gets one dropdown label, even with the same name on two apps", () => {
  const labels = accountLabels(accounts);
  assert.equal(labels.get("acc_ig"), "Saffron Table (Instagram)");
  assert.equal(labels.get("acc_x"), "Saffron Table (X)");
  const twins = accountLabels([{ id: "a", platform: "x", displayName: "Shop", handle: "shop1" }, { id: "b", platform: "x", displayName: "Shop", handle: "shop2" }]);
  assert.deepEqual([...twins.values()], ["Shop (X)", "Shop @shop2 (X)"]);
});

test("a ready row becomes a post at its time in the sheet's time zone", () => {
  const { rows, problem } = read([row()]);
  assert.equal(problem, "");
  const [first] = rows;
  assert.equal(first.problem, undefined);
  assert.equal(first.accountId, "acc_x");
  assert.equal(first.app, "x");
  assert.equal(first.at, "2026-12-05T04:00:00.000Z", "09:30 in India is 04:00 UTC");
  assert.match(first.rowId, /^r\d{8}$/);
});

test("rows are read the ways people type them", () => {
  // Sheets' own date and time numbers, 12-hour times, plain account names, @handles, and an app worked out from the account.
  const { rows } = read([
    row({ date: 46361, time: 0.75, account: "Saffron Table" }),
    row({ date: "05/12/2026", time: "6:30 PM", app: "", account: "Arjun Menon" }),
    row({ app: "twitter", account: "@saffron" }),
  ]);
  assert.equal(rows[0].problem, undefined);
  assert.equal(rows[0].date, "2026-12-05");
  assert.equal(rows[0].time, "18:00");
  assert.equal(rows[1].problem, undefined);
  assert.equal(rows[1].app, "linkedin");
  assert.equal(rows[1].time, "18:30");
  assert.equal(rows[2].accountId, "acc_x");
});

test("problems are said plainly, one per row", () => {
  const problems = read([
    row({ date: "tomorrow" }),
    row({ time: "" }),
    row({ app: "TikTok" }),
    row({ account: "Nobody" }),
    row({ app: "Instagram", account: "Saffron Table (X)" }),
    row({ app: "", account: "Saffron Table" }),
    row({ app: "Facebook", account: "Old Page" }),
    row({ text: "" }),
    row({ text: "x".repeat(281) }),
    row({ app: "Instagram", account: "Saffron Table" }),
    row({ media: "notes.docx" }),
    row({ media: "a.jpg, b.jpg" }),
    row({ kind: "Funny" }),
  ]).rows.map((item) => item.problem);
  assert.match(problems[0], /Write the date like/);
  assert.match(problems[1], /Add the time/);
  assert.match(problems[2], /isn't an app/);
  assert.match(problems[3], /no account "Nobody"/);
  assert.match(problems[4], /isn't an Instagram account/);
  assert.match(problems[5], /More than one/);
  assert.match(problems[6], /turned off/);
  assert.match(problems[7], /Add the post text/);
  assert.match(problems[8], /280 characters/);
  assert.match(problems[9], /Instagram needs a photo or video/);
  assert.match(problems[10], /isn't a photo or video/);
  assert.match(problems[11], /one photo or video/);
  assert.match(problems[12], /Brand, Niche or Personal/);
});

test("empty date and time post as soon as possible; copied row ids get new ones", () => {
  const { rows } = read([row({ date: "", time: "", rowId: "rabcdef12" }), row({ rowId: "rabcdef12" }), row({ text: "", app: "", account: "", date: "", time: "", rowId: "rdeadbeef" })]);
  assert.equal(rows[0].at, null);
  assert.equal(rows[0].problem, undefined);
  assert.equal(rows[0].rowId, "rabcdef12");
  assert.notEqual(rows[1].rowId, "rabcdef12");
  assert.equal(rows[2].empty, true);
  assert.equal(rows[2].rowId, "", "an emptied row lets go of its id");
});

test("Drive links are read as file ids", () => {
  assert.equal(driveFileId("https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view?usp=sharing"), "1AbCdEfGhIjKlMnOpQrStUvWxYz");
  assert.equal(driveFileId("https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUvWxYz"), "1AbCdEfGhIjKlMnOpQrStUvWxYz");
  assert.equal(driveFileId("menu.jpg"), "");
});

const queued = (id, fields = {}) => ({ id, status: "queued", accountId: "acc_x", fileName: "", scheduledAt: "2026-12-05T04:00:00.000Z", ...fields });

test("a new ready row is scheduled once; an unchanged one is left alone", () => {
  const { rows } = read([row({ rowId: "r11111111" })]);
  const first = planSheet(rows, { state: { rows: {} }, now: NOW, spreadsheetId: "S" });
  assert.equal(first.actions.length, 1);
  const [create] = first.actions;
  assert.equal(create.type, "create");
  assert.equal(create.input.sourceSubmissionId, "sheet:S:r11111111");
  assert.equal(create.input.scheduledAt, "2026-12-05T04:00:00.000Z");
  assert.equal(create.input.postFormat, "text");
  const { rows: remembered } = applySheetResults({ rows: {} }, [{ type: "create", rowId: "r11111111", uploadId: "up1", attempt: 0, fingerprint: create.fingerprint }]);
  const again = planSheet(rows, { state: { rows: remembered }, uploadsById: new Map([["up1", queued("up1")]]), now: NOW, spreadsheetId: "S" });
  assert.deepEqual(again.actions, []);
  const shown = rowStatus(rows[0], { record: remembered.r11111111, upload: queued("up1"), timeZone: "Asia/Kolkata" });
  assert.equal(shown.status, "Scheduled for Sat 05 Dec 2026, 9:30 AM");
});

test("editing a row changes its post; a new account or media replaces it with a new try", () => {
  const original = read([row({ rowId: "r22222222" })]).rows;
  const fingerprint = planSheet(original, { now: NOW }).actions[0].fingerprint;
  const state = { rows: { r22222222: { uploadId: "up2", attempt: 0, fingerprint } } };
  const uploadsById = new Map([["up2", queued("up2")]]);
  const edited = read([row({ rowId: "r22222222", time: "11:00", text: "Biryani Saturday" })]).rows;
  const [update] = planSheet(edited, { state, uploadsById, now: NOW, spreadsheetId: "S" }).actions;
  assert.equal(update.type, "update");
  assert.equal(update.input.caption, "Biryani Saturday");
  assert.equal(update.input.scheduledAt, "2026-12-05T05:30:00.000Z");
  const moved = read([row({ rowId: "r22222222", app: "LinkedIn", account: "Arjun Menon" })]).rows;
  const actions = planSheet(moved, { state, uploadsById, now: NOW, spreadsheetId: "S" }).actions;
  assert.deepEqual(actions.map((action) => action.type), ["delete", "create"]);
  assert.equal(actions[1].input.sourceSubmissionId, "sheet:S:r22222222:1");
});

test("unticking Ready, a problem, or deleting the row cancels the waiting post", () => {
  const state = { rows: { r33333333: { uploadId: "up3", fingerprint: "old" }, r44444444: { uploadId: "up4", fingerprint: "old" }, r55555555: { uploadId: "up5", fingerprint: "old" } } };
  const uploadsById = new Map(["up3", "up4", "up5"].map((id) => [id, queued(id)]));
  const rows = read([row({ rowId: "r33333333", ready: false }), row({ rowId: "r44444444", app: "TikTok" })]).rows;
  const plan = planSheet(rows, { state, uploadsById, now: NOW });
  assert.deepEqual(plan.actions.map((action) => [action.type, action.uploadId]), [["delete", "up3"], ["delete", "up4"], ["delete", "up5"]]);
  assert.equal(plan.notes.get("r33333333").kind, "draft");
  assert.equal(plan.notes.get("r44444444").kind, "problem");
  const applied = applySheetResults(state, plan.actions.map((action) => ({ type: "delete", rowId: action.rowId, gone: action.gone })), { goneRowIds: plan.goneRowIds });
  assert.equal(applied.rows.r55555555, undefined, "a deleted row is forgotten");
  assert.equal(applied.rows.r33333333.uploadId, null);
});

test("a sheet that suddenly looks empty cancels nothing", () => {
  const state = { rows: Object.fromEntries(["a", "b", "c"].map((key) => [`r0000000${key}`, { uploadId: `up_${key}` }])) };
  const uploadsById = new Map(["a", "b", "c"].map((key) => [`up_${key}`, queued(`up_${key}`)]));
  const plan = planSheet([], { state, uploadsById, now: NOW });
  assert.equal(plan.guarded, true);
  assert.deepEqual(plan.actions, []);
});

test("posted and posting rows never change, and their status shows the link", () => {
  const rows = read([row({ rowId: "r66666666", text: "Edited after posting" })]).rows;
  const posted = { id: "up6", status: "posted", accountId: "acc_x", postedAt: "2026-12-05T04:01:00.000Z", postUrl: "https://x.com/saffron/status/1" };
  const plan = planSheet(rows, { state: { rows: { r66666666: { uploadId: "up6", fingerprint: "old" } } }, uploadsById: new Map([["up6", posted]]), now: NOW });
  assert.deepEqual(plan.actions, []);
  const shown = rowStatus(rows[0], { record: { uploadId: "up6" }, upload: posted, timeZone: "Asia/Kolkata" });
  assert.equal(shown.status, "Posted ✓ Sat 05 Dec 2026, 9:31 AM");
  assert.equal(shown.link, "https://x.com/saffron/status/1");
  // Once remembered as posted, it stays posted even if Publishing tidies the post away.
  assert.deepEqual(planSheet(rows, { state: { rows: { r66666666: { posted: { at: posted.postedAt, link: posted.postUrl } } } }, now: NOW }).actions, []);
  assert.match(rowStatus(rows[0], { record: { posted: { at: posted.postedAt, link: "javascript:alert(1)" } }, timeZone: "UTC" }).status, /^Posted/);
  assert.equal(rowStatus(rows[0], { record: { posted: { at: posted.postedAt, link: "javascript:alert(1)" } }, timeZone: "UTC" }).link, "");
});

test("a failed post waits until the row is changed, then tries again", () => {
  const rows = read([row({ rowId: "r77777777" })]).rows;
  const fingerprint = planSheet(rows, { now: NOW }).actions[0].fingerprint;
  const failed = { id: "up7", status: "failed", accountId: "acc_x", failureReason: "Login needed." };
  const state = { rows: { r77777777: { uploadId: "up7", attempt: 0, fingerprint } } };
  assert.deepEqual(planSheet(rows, { state, uploadsById: new Map([["up7", failed]]), now: NOW }).actions, []);
  assert.equal(rowStatus(rows[0], { record: state.rows.r77777777, upload: failed }).status, "Failed: Login needed. Change the date or time to try again.");
  const changed = read([row({ rowId: "r77777777", time: "10:30" })]).rows;
  const [retry] = planSheet(changed, { state, uploadsById: new Map([["up7", failed]]), now: NOW, spreadsheetId: "S" }).actions;
  assert.equal(retry.type, "create");
  assert.equal(retry.input.sourceSubmissionId, "sheet:S:r77777777:1");
});

test("past times, duplicates, and posts removed in Publishing are explained", () => {
  const rows = read([row({ rowId: "r88888888", date: "2026-11-20" }), row({ rowId: "r99999999" }), row({ rowId: "raaaaaaaa" })]).rows;
  const plan = planSheet(rows, { now: NOW });
  assert.equal(plan.notes.get("r88888888").message, "It reads as Fri 20 Nov 2026, 9:30 AM, which has passed. Write a later date and time, like 2026-12-25 and 14:30 (or empty both to post now).");
  assert.equal(plan.actions.length, 1);
  assert.match(plan.notes.get("raaaaaaaa").message, /same post as row 3/);
  const fingerprint = plan.actions[0].fingerprint;
  const removed = planSheet(rows.slice(1, 2), { state: { rows: { r99999999: { uploadId: "gone", fingerprint } } }, now: NOW });
  assert.equal(removed.notes.get("r99999999").kind, "removed");
  assert.deepEqual(removed.actions, []);
});

test("rows with media wait for the copy from Drive, then post with it", () => {
  const rows = read([row({ rowId: "rbbbbbbbb", app: "Instagram", account: "Saffron Table (Instagram)", media: "menu.jpg" })]).rows;
  rows[0].media = { fileId: "f1", version: "v1", percent: 40 };
  const waiting = planSheet(rows, { now: NOW });
  assert.deepEqual(waiting.actions, []);
  assert.equal(rowStatus(rows[0], { note: waiting.notes.get("rbbbbbbbb") }).status, "Getting the media from Drive… 40%");
  rows[0].media = { fileId: "f1", version: "v1", record: { kind: "image", fileName: "stored-menu.jpg", name: "menu.jpg", mimeType: "image/jpeg", size: 10, artifact: { fileName: "stored-menu.jpg" } } };
  const [create] = planSheet(rows, { now: NOW, spreadsheetId: "S" }).actions;
  assert.equal(create.input.postFormat, "image");
  assert.equal(create.input.fileName, "stored-menu.jpg");
  assert.equal(create.input.rightsConfirmed, true);
  // A new version of the same file is a change.
  rows[0].media = { ...rows[0].media, version: "v2" };
  assert.notEqual(planSheet(rows, { now: NOW }).actions[0].fingerprint, create.fingerprint);
});

test("YouTube videos and Reddit posts carry their title", () => {
  const youtube = [{ id: "acc_yt", platform: "youtube", enabled: true, displayName: "Saffron TV" }, { id: "acc_rd", platform: "reddit", enabled: true, displayName: "saffron_r" }];
  const { rows } = readSheetRows([SHEET_HEADERS, row({ app: "YouTube", account: "Saffron TV", media: "tour.mp4", title: "Kitchen tour" }), row({ app: "Reddit", account: "saffron_r", title: "" })], { accounts: youtube, now: NOW, newId: ids });
  assert.match(rows[1].problem, /Reddit posts need a Title/);
  rows[0].media = { fileId: "f2", version: "1", record: { kind: "video", fileName: "tour.mp4", name: "tour.mp4", mimeType: "video/mp4", size: 5 } };
  const [create] = planSheet(rows.slice(0, 1), { now: NOW }).actions;
  assert.equal(create.input.title, "Kitchen tour");
  assert.deepEqual(create.input.platformOptions, { youtube: { audience: "not_made_for_kids", visibility: "public" } });
});

test("status words count up for the Sheet page", () => {
  assert.deepEqual(sheetCounts([{ status: "Scheduled for x" }, { status: "Posted ✓" }, { status: "Problem: x" }, { status: "Draft: x" }, { status: "Failed: x" }, { status: "Getting the media" }, { status: "" }]), { scheduled: 1, posted: 1, problems: 1, drafts: 1, failed: 1, waiting: 1 });
});

test("an Excel file's posts become sheet rows, unticked", () => {
  const rows = rowsFromExcel([
    ["My plan"],
    ["Date", "Time", "Platform", "Caption", "Image"],
    ["46361", "0.375", "Instagram", "Menu day", "menu.jpg"],
    ["", "", "", "", ""],
    ["2026-12-06", "6:30 PM", "X", "Hello", ""],
  ]);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0].slice(0, 10), ["2026-12-05", "09:00", "Instagram", "", "", "Menu day", "menu.jpg", "", "", false]);
  assert.equal(rows[1][1], "18:30");
  assert.throws(() => rowsFromExcel([["a", "b"]]), /heading row/);
});

test("the sheet reads dates the person's way", () => {
  assert.equal(sheetLocale("en-IN"), "en_IN");
  assert.equal(sheetLocale("en-GB"), "en_GB");
  assert.equal(sheetLocale("hi"), "hi");
  assert.equal(sheetLocale("en-US-u-ca-gregory"), "en_US");
  assert.equal(sheetLocale("<script>"), "");
  assert.equal(sheetLocale(""), "");
});

test("the Time dropdown has every quarter hour, and the Lists tab holds every dropdown", async () => {
  const { TIME_CHOICES, listValues } = await import("../server/google-sheets-api.js");
  assert.equal(TIME_CHOICES.length, 96);
  assert.deepEqual(TIME_CHOICES.slice(0, 2), ["12:00 AM", "12:15 AM"]);
  assert.equal(TIME_CHOICES[38], "9:30 AM");
  assert.equal(TIME_CHOICES[95], "11:45 PM");
  const rows = listValues(["B (X)", "A (Instagram)"], ["instagram", "x"], ["menu.jpg"], ["Riya", "Arun"]);
  assert.deepEqual(rows[0], ["Accounts", "Apps", "Kinds", "Media", "Times", "People"]);
  assert.deepEqual(rows[1], ["A (Instagram)", "Instagram", "Brand", "menu.jpg", "12:00 AM", "Arun"]);
  assert.equal(rows.length, 97);
  // Times picked from the list are read back as times.
  const { rows: read } = readSheetRows([SHEET_HEADERS, row({ time: "2:45 PM" })], { accounts, timeZone: "UTC", now: NOW, newId: ids });
  assert.equal(read[0].time, "14:45");
});
