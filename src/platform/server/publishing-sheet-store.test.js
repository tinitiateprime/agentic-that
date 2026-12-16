import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

process.env.DATA_STORE = "json";
process.env.PUBLISHING_SHEET_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), "publishing-sheet-"));
process.env.PERSONAS_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), "publishing-sheet-personas-"));
process.env.CREDENTIAL_ENCRYPTION_KEY = "test-key-0123456789-abcdefghijklmnopqrstuvwxyz";
process.env.GOOGLE_OAUTH_CLIENT_ID = "client";
process.env.GOOGLE_OAUTH_CLIENT_SECRET = "secret";
process.env.PLATFORM_PUBLIC_URL = "https://www.agenticthat.com";

const {
  checkSheet, checkSheetIfDue, createPostingSheet, expectSheetEdits, disconnectSheets, finishSheetUpload, importRowsToSheet,
  saveSheetsConnection, sheetHookWorkspace, sheetOverview, sheetTestHooks, startSheetUpload,
  syncCompanyDriveSharing, syncCompanyDriveSharingIfDue, myDriveFolders, saveToCompanyDrive, setDriveEmail, driveTeam,
} = await import("./publishing-sheet-store.js");
const { SHEET_HEADERS } = await import("../sheets/sheet-model.js");
const { isTextFormula, textKey } = await import("../studio/sheet-fill.js");
const { rememberSaved } = await import("./studio-records.js");

let now = Date.parse("2026-12-01T00:00:00.000Z");
const realNow = Date.now;

function fakeWorld() {
  const accounts = [
    { id: "acc_x", platform: "x", displayName: "Saffron Table", enabled: true },
    { id: "acc_ig", platform: "instagram", displayName: "Saffron Table", enabled: true },
  ];
  const uploads = new Map();
  const calls = [];
  const stages = new Map();
  const stored = [];
  const labels = [];
  let next = 1;
  const publishing = {
    snapshot: async () => ({ accounts, uploads: [...uploads.values()].map((upload) => ({ ...upload })) }),
    createUploads: async (principal, inputs) => inputs.map((input) => {
      calls.push(["create", input.sourceSubmissionId]);
      const existing = [...uploads.values()].find((upload) => upload.sourceSubmissionId === input.sourceSubmissionId);
      if (existing) return existing;
      if (input.scheduledAt && Date.parse(input.scheduledAt) <= now) throw new Error("Scheduled publishing time must be in the future.");
      const upload = { id: `up_${next++}`, ...input, platform: accounts.find((item) => item.id === input.accountId).platform, status: "queued", statusDetail: "queued", createdByUserId: principal.userId, createdByName: principal.name };
      uploads.set(upload.id, upload);
      return upload;
    }),
    updateUpload: async (_principal, id, input) => {
      calls.push(["update", id]);
      Object.assign(uploads.get(id), input);
      return uploads.get(id);
    },
    deleteUpload: async (_principal, id) => {
      calls.push(["delete", id]);
      if (!uploads.delete(id)) throw new Error("Post not found.");
      return { ok: true };
    },
    createStage: async (_principal, input) => {
      const stage = { id: `stage_${stages.size + 1}`, fileName: `stored-${input.originalName}`, chunkSize: 4, offset: 0, size: input.size, mimeType: input.mimeType, originalName: input.originalName, parts: [] };
      stages.set(stage.id, stage);
      return stage;
    },
    getStage: async (_workspaceId, id) => {
      if (!stages.has(id)) throw new Error("Upload session was not found.");
      return stages.get(id);
    },
    storePart: async (bytes, part) => {
      stored.push([part.index, Buffer.from(bytes).toString()]);
      return { ...part, byteSize: bytes.length };
    },
    advanceParts: async (_principal, id, parts) => {
      const stage = stages.get(id);
      for (const part of parts) {
        assert.equal(part.offset, stage.offset, "parts arrive in order");
        stage.offset += part.byteSize;
      }
      return { offset: stage.offset };
    },
    finishStaged: async (_principal, id) => {
      const stage = stages.get(id);
      assert.equal(stage.offset, stage.size);
      return { originalName: stage.originalName, fileName: stage.fileName, mimeType: stage.mimeType, size: stage.size, artifact: { fileName: stage.fileName } };
    },
    labelUploads: async (_workspaceId, kinds) => { labels.push(kinds); },
  };
  const grid = [SHEET_HEADERS.slice()];
  const files = [];
  const google = {
    grid,
    files,
    reads: 0,
    beforeSecondRead: null,
    refresh: async () => ({ accessToken: "fresh-token", refreshToken: "", expiresIn: 3600 }),
    createPostingSheet: async (_token, input) => {
      google.created = input;
      return { spreadsheetId: "sheet1", url: "https://docs.google.com/spreadsheets/d/sheet1", title: "Saffron – Posts", timeZone: input.timeZone, postsSheetId: 101, folderId: "folder", folderUrl: "https://drive.google.com/drive/folders/folder", mediaFolderId: "media", mediaFolderUrl: "https://drive.google.com/drive/folders/media", lookVersion: google.makeOldSheet ? undefined : 4 };
    },
    writeLists: async (_token, _id, lists) => { google.lists = lists; },
    refreshSheetLook: async () => { google.lookRefreshed = (google.lookRefreshed || 0) + 1; },
    readPostingSheet: async () => {
      google.reads += 1;
      if (google.reads % 2 === 0 && google.beforeSecondRead) {
        google.beforeSecondRead();
        google.beforeSecondRead = null;
      }
      // Like Google: a Post text formula shows what it looks up (at once, as Sheets does).
      const values = grid.map((row) => row.map((value, column) => (column === 5 && isTextFormula(value) ? google.texts.get(textKey(row[6], row[2])) || "" : value)));
      return { title: "Saffron – Posts", timeZone: "Asia/Kolkata", postsTitle: "Posts", values };
    },
    writeCells: async (_token, _id, _title, cells) => {
      for (const cell of cells) {
        while (grid.length < cell.row) grid.push([]);
        grid[cell.row - 1][cell.column] = cell.value;
      }
    },
    appendRows: async (_token, _id, _title, rows) => { grid.push(...rows); },
    texts: new Map(),
    writeTexts: async (_token, _id, rows) => { google.texts = new Map(rows); google.textWrites = (google.textWrites || 0) + 1; },
    readTextFormulas: async (_token, _id, _title, column, first, last) => Array.from({ length: last - first + 1 }, (_, index) => String(grid[first - 1 + index]?.[column] ?? "")),
    writeRows: async (_token, _id, _title, start, rows) => {
      rows.forEach((values, index) => {
        while (grid.length < start + index) grid.push([]);
        grid[start - 1 + index] = values.slice();
      });
    },
    listMediaFiles: async () => files,
    getDriveFile: async (_token, id) => files.find((file) => file.id === id),
    downloadRange: async (_token, id, start, end) => Buffer.from(files.find((file) => file.id === id).content.slice(start, end + 1)),
    revokeGoogleToken: async () => { google.revoked = true; },
    watches: [],
    stopped: [],
    watchFile: async (_token, fileId, body) => {
      google.watches.push({ fileId, ...body });
      return { resourceId: `res_${google.watches.length}`, expiration: body.expiration };
    },
    stopWatch: async (_token, watch) => { google.stopped.push(watch.channelId); },
    noGoogle: new Set(),
    // email → the files shared with it
    shared: new Map(),
    shareFile: async (_token, fileId, email) => {
      if (google.noGoogle.has(email)) throw Object.assign(new Error("no Google account"), { code: "no_google" });
      if (!google.shared.has(email)) google.shared.set(email, new Set());
      google.shared.get(email).add(fileId);
      return `perm_${email}_${fileId}`;
    },
    unshareFile: async (_token, fileId, permissionId) => {
      for (const [email, files] of google.shared) {
        if (permissionId === `perm_${email}_${fileId}`) files.delete(fileId);
        if (!files.size) google.shared.delete(email);
      }
    },
  };
  google.links = [];
  google.folders = new Map();
  google.closeLinkAccess = async (_token, fileId) => { google.links.push(fileId); };
  google.placed = [];
  google.placeInFolder = async (_token, fileId, folderId) => { google.placed.push([fileId, folderId]); return false; };
  google.ensureFolder = async (_token, name, parentId) => {
    const key = `${parentId}/${name}`;
    if (!google.folders.has(key)) google.folders.set(key, { id: `f${google.folders.size + 1}`, url: `https://drive.google.com/drive/folders/f${google.folders.size + 1}` });
    return google.folders.get(key);
  };
  google.memberFiles = new Map();
  google.listFolderTree = async (_token, folderId) => google.memberFiles.get(folderId) || [];
  google.uploads = [];
  google.uploadFile = async (_token, file) => { google.uploads.push(file); return { id: `file_${google.uploads.length}`, name: file.name, url: "" }; };
  const team = { members: [] };
  return { publishing, google, team, uploads, calls, stored, labels, grid, files };
}

// Date, Time, App, Account, Who, Post text, Media, Title, Kind, Ready, Status, Post link, Row ID
const row = (fields = {}) => {
  const values = { date: "2026-12-05", time: "09:30", app: "X", account: "Saffron Table (X)", who: "", text: "Biryani Friday", media: "", title: "", kind: "", ready: true, ...fields };
  return [values.date, values.time, values.app, values.account, values.who, values.text, values.media, values.title, values.kind, values.ready, "", "", ""];
};
const status = (world, number) => world.grid[number - 1][10];

async function setUp(workspaceId, prepare = () => {}) {
  const world = fakeWorld();
  prepare(world);
  sheetTestHooks.use({ publishing: world.publishing, google: world.google, team: { members: async () => world.team.members }, now: () => now });
  const principal = { workspaceId, userId: "user_owner", name: "Owner" };
  await saveSheetsConnection(principal, { email: "owner@example.com", accessToken: "token", refreshToken: "refresh", expiresIn: 3600 });
  await createPostingSheet(principal, { companyName: "Saffron", timeZone: "Asia/Kolkata", language: "en-IN" });
  return { world, principal };
}

test("connect, make the sheet, and a Ready row is scheduled with its status written back", async (t) => {
  t.after(() => { Date.now = realNow; });
  Date.now = () => now;
  const { world, principal } = await setUp("ws_sheet_1");
  assert.equal(world.google.created.timeZone, "Asia/Kolkata");
  assert.equal(world.google.created.locale, "en_IN", "dates typed in the sheet are read day first in India");
  assert.deepEqual(world.google.created.accountLabels, ["Saffron Table (X)", "Saffron Table (Instagram)"]);
  world.grid.push(row(), row({ ready: false, text: "Not yet" }));

  const result = await checkSheet(principal.workspaceId, { force: true });
  assert.equal(result.ran, true);
  assert.equal(result.lastCheck.ok, true, result.lastCheck.error);
  assert.deepEqual(world.calls.map(([type]) => type), ["create"]);
  const [upload] = world.uploads.values();
  assert.equal(upload.scheduledAt, "2026-12-05T04:00:00.000Z");
  assert.equal(upload.createdByUserId, "user_owner");
  assert.equal(status(world, 2), "Scheduled for Sat 05 Dec 2026, 9:30 AM");
  assert.match(world.grid[1][12], /^r[a-f0-9]{10}$/, "the row got its id");
  assert.equal(status(world, 3), "Draft: tick Ready to schedule it.");
  assert.deepEqual(result.lastCheck.counts, { scheduled: 1, posted: 0, problems: 0, drafts: 1, failed: 0, waiting: 0 });

  // Checking again changes nothing.
  await checkSheet(principal.workspaceId, { force: true });
  assert.equal(world.calls.length, 1);

  // Posted: the status and link follow.
  Object.assign(upload, { status: "posted", postedAt: "2026-12-05T04:01:00.000Z", postUrl: "https://x.com/s/status/1" });
  await checkSheet(principal.workspaceId, { force: true });
  assert.equal(status(world, 2), "Posted ✓ Sat 05 Dec 2026, 9:31 AM");
  assert.equal(world.grid[1][11], "https://x.com/s/status/1");
});

test("the desktop helper's backup checks come every few minutes, and never twice at once", async (t) => {
  t.after(() => { Date.now = realNow; });
  Date.now = () => now;
  const { world, principal } = await setUp("ws_sheet_2");
  world.grid.push(row());
  await checkSheetIfDue(principal.workspaceId);
  assert.equal(world.calls.length, 1);
  world.grid.push(row({ text: "Second post", time: "11:00" }));
  await checkSheetIfDue(principal.workspaceId);
  assert.equal(world.calls.length, 1, "too soon");
  // Drive tells us about each change, so without one the backup check comes every 5 minutes.
  now += 3 * 60_000;
  await checkSheetIfDue(principal.workspaceId);
  assert.equal(world.calls.length, 1, "Drive reports changes: the backup waits");
  now += 3 * 60_000;
  await checkSheetIfDue(principal.workspaceId);
  assert.equal(world.calls.length, 2);
  // A check that is still running holds the sheet: another one doesn't start.
  let release;
  const read = world.google.readPostingSheet;
  world.google.readPostingSheet = async (...args) => { await new Promise((resolve) => { release = resolve; }); return read(...args); };
  sheetTestHooks.use({ google: world.google });
  const first = checkSheet(principal.workspaceId, { force: true });
  for (let wait = 0; !release && wait < 400; wait += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.ok(release, "the first check reached the sheet");
  assert.equal((await checkSheet(principal.workspaceId, { force: true })).ran, false);
  assert.equal((await sheetOverview(principal.workspaceId)).checking, true);
  world.google.readPostingSheet = read;
  release();
  assert.equal((await first).ran, true);
  assert.equal((await sheetOverview(principal.workspaceId)).checking, false);
});

test("a photo in the Media folder is copied in parts, then posted with the row", async (t) => {
  t.after(() => { Date.now = realNow; });
  Date.now = () => now;
  const { world, principal } = await setUp("ws_sheet_3");
  world.files.push({ id: "file_menu", name: "Menu.JPG", mimeType: "image/jpeg", size: 10, version: "2026-11-30T00:00:00Z", content: "0123456789" });
  world.grid.push(row({ app: "Instagram", account: "Saffron Table (Instagram)", media: "menu.jpg", kind: "Niche" }), row({ app: "Instagram", account: "Saffron Table (Instagram)", media: "missing.jpg", text: "Other" }));
  const result = await checkSheet(principal.workspaceId, { force: true });
  assert.deepEqual(world.stored, [[0, "0123"], [1, "4567"], [2, "89"]]);
  const [upload] = world.uploads.values();
  assert.equal(upload.postFormat, "image");
  assert.equal(upload.fileName, "stored-Menu.JPG");
  assert.match(status(world, 3), /^Problem: "missing.jpg" isn't in the Media folder/);
  assert.deepEqual(world.labels, [{ [upload.id]: "niche" }]);
  assert.equal(result.lastCheck.problems[0].row, 3);
  // The copy is kept: checking again doesn't download it again.
  await checkSheet(principal.workspaceId, { force: true });
  assert.equal(world.stored.length, 3);
});

test("statuses aren't written into rows that moved during the check", async (t) => {
  t.after(() => { Date.now = realNow; });
  Date.now = () => now;
  const { world, principal } = await setUp("ws_sheet_4");
  world.grid.push(row());
  world.google.beforeSecondRead = () => world.grid.splice(1, 0, row({ text: "Inserted above" }));
  const result = await checkSheet(principal.workspaceId, { force: true });
  assert.match(result.lastCheck.warning, /changed while it was being checked/);
  assert.equal(world.grid[1][10], "", "nothing was written");
  // Next time it settles: the inserted row is scheduled too, each row has its own status.
  await checkSheet(principal.workspaceId, { force: true });
  assert.equal(world.uploads.size, 2);
  assert.match(status(world, 2), /^Scheduled/);
  assert.match(status(world, 3), /^Scheduled/);
});

test("Excel rows are added unticked; disconnecting forgets Google but leaves scheduled posts", async (t) => {
  t.after(() => { Date.now = realNow; });
  Date.now = () => now;
  const { world, principal } = await setUp("ws_sheet_5");
  const { added } = await importRowsToSheet(principal, [["Date", "Time", "App", "Account", "Caption"], ["2026-12-07", "10:00", "X", "Saffron Table", "From Excel"]]);
  assert.equal(added, 1);
  assert.equal(world.grid[1][5], "From Excel");
  assert.equal(world.grid[1][9], false);
  world.grid[1][9] = true;
  await checkSheet(principal.workspaceId, { force: true });
  assert.equal(world.uploads.size, 1);
  const overview = await disconnectSheets(principal);
  assert.equal(world.google.revoked, true);
  assert.equal(overview.google, null);
  assert.equal(overview.sheet, null);
  assert.equal(world.uploads.size, 1);
  assert.equal((await sheetOverview(principal.workspaceId)).google, null);
});

test("an expired Google token is refreshed before the check", async (t) => {
  t.after(() => { Date.now = realNow; });
  Date.now = () => now;
  const { world, principal } = await setUp("ws_sheet_6");
  now += 2 * 3600_000;
  let refreshed = 0;
  world.google.refresh = async () => { refreshed += 1; return { accessToken: "fresh", refreshToken: "", expiresIn: 3600 }; };
  sheetTestHooks.use({ google: world.google });
  world.grid.push(row({ date: "2026-12-09" }));
  const result = await checkSheet(principal.workspaceId, { force: true });
  assert.equal(result.lastCheck.ok, true, result.lastCheck.error);
  assert.equal(refreshed, 1);
});

test("a post that went out shows Posted in the sheet on the desktop helper's next call", async (t) => {
  t.after(() => { Date.now = realNow; });
  Date.now = () => now;
  const { world, principal } = await setUp("ws_sheet_7");
  world.grid.push(row({ date: "2026-12-09" }));
  await checkSheet(principal.workspaceId, { force: true });
  const reads = world.google.reads;
  // Nothing changed: the minute call doesn't even open the sheet.
  now += 20_000;
  await checkSheetIfDue(principal.workspaceId);
  assert.equal(world.google.reads, reads);
  // Posted: the next minute call writes it straight away.
  const [upload] = world.uploads.values();
  Object.assign(upload, { status: "posted", postedAt: "2026-12-09T04:01:00.000Z", postUrl: "https://x.com/s/status/2" });
  now += 20_000;
  await checkSheetIfDue(principal.workspaceId);
  assert.match(status(world, 2), /^Posted ✓/);
});

test("Google Drive's notices start a check, and only signed notices for this sheet count", async (t) => {
  t.after(() => { Date.now = realNow; });
  Date.now = () => now;
  const { world, principal } = await setUp("ws_sheet_8");
  world.grid.push(row({ date: "2026-12-09" }));
  await checkSheet(principal.workspaceId, { force: true });
  const [watch] = world.google.watches;
  assert.equal(watch.fileId, "sheet1");
  assert.equal(watch.address, "https://www.agenticthat.com/api/publishing-sheet/hook");
  assert.equal((await sheetOverview(principal.workspaceId)).live, true);
  assert.equal(await sheetHookWorkspace({ channelId: watch.id, token: watch.token, state: "update" }), principal.workspaceId);
  assert.equal(await sheetHookWorkspace({ channelId: watch.id, token: watch.token, state: "sync" }), "", "the first notice only says the watch started");
  assert.equal(await sheetHookWorkspace({ channelId: watch.id, token: `${principal.workspaceId}.forged`, state: "update" }), "");
  assert.equal(await sheetHookWorkspace({ channelId: "other", token: watch.token, state: "update" }), "");
  // A watch near its end is renewed and the old one stopped.
  now += 22 * 3600_000;
  await checkSheet(principal.workspaceId, { force: true });
  assert.equal(world.google.watches.length, 2);
  assert.deepEqual(world.google.stopped, [watch.id]);
});

test("a saved post's text shows the moment Media and App are picked, then becomes plain words", async (t) => {
  t.after(() => { Date.now = realNow; });
  Date.now = () => now;
  const { world, principal } = await setUp("ws_sheet_text");
  await rememberSaved(principal.workspaceId, "biz1", [{ fileId: "f_idly", name: "2026-12-16 Idly.png", captions: { instagram: "Idly for Instagram #idly", facebook: "Idly for Facebook", x: "Idly for X" }, kind: "brand", createdAt: "2026-12-01T00:00:00.000Z" }]);
  world.grid.push(row({ app: "Instagram", account: "Saffron Table (Instagram)", text: "", media: "", ready: false }));
  await checkSheet(principal.workspaceId, { force: true });
  assert.equal(world.google.texts.get("2026-12-16 idly.png|instagram"), "Idly for Instagram #idly");
  assert.ok(isTextFormula(world.grid[1][5]), "an empty Post text holds the formula");
  assert.ok(isTextFormula(world.grid[40][5]), "rows below get it too");
  assert.match(world.grid[1][5], /XLOOKUP\(LOWER\(TRIM\(\$G2\)&"\|"&TRIM\(\$C2\)\)/);

  // Picking the Media shows the words at once (Sheets works the formula out).
  world.grid[1][6] = "2026-12-16 Idly.png";
  const shown = await world.google.readPostingSheet();
  assert.equal(shown.values[1][5], "Idly for Instagram #idly");
  // The next check makes them plain words, to edit like any other.
  await checkSheet(principal.workspaceId, { force: true });
  assert.equal(world.grid[1][5], "Idly for Instagram #idly");

  // Another app: the untouched words follow it.
  world.grid[1][2] = "X";
  world.grid[1][3] = "Saffron Table (X)";
  await checkSheet(principal.workspaceId, { force: true });
  assert.ok(isTextFormula(world.grid[1][5]));
  await checkSheet(principal.workspaceId, { force: true });
  assert.equal(world.grid[1][5], "Idly for X");

  // Words someone changed stay, whatever is picked.
  world.grid[1][5] = "My own words";
  world.grid[1][2] = "Instagram";
  world.grid[1][3] = "Saffron Table (Instagram)";
  await checkSheet(principal.workspaceId, { force: true });
  assert.equal(world.grid[1][5], "My own words");

  // Rows added from Create go right under the last filled row, not below the formulas.
  await importRowsToSheet(principal, [["Date", "Time", "App", "Account", "Post text"], ["2026-12-20", "10:00", "X", "Saffron Table (X)", "Hello"]]);
  assert.equal(world.grid[2][5], "Hello");
});

test("after posts are saved from Create, the sheet is checked every minute even while Drive reports changes", async (t) => {
  t.after(() => { Date.now = realNow; });
  Date.now = () => now;
  const { world, principal } = await setUp("ws_sheet_8b");
  world.grid.push(row({ date: "2026-12-09" }));
  await checkSheet(principal.workspaceId, { force: true });
  assert.equal((await sheetOverview(principal.workspaceId)).live, true);
  const reads = world.google.reads;
  // Watched: a minute later the helper's call waits for Drive's notice.
  now += 61_000;
  await checkSheetIfDue(principal.workspaceId);
  assert.equal(world.google.reads, reads);
  // Just saved from Create: the next minute call reads the sheet.
  assert.equal(await expectSheetEdits(principal.workspaceId), true);
  now += 61_000;
  await checkSheetIfDue(principal.workspaceId);
  assert.ok(world.google.reads > reads, "checked within a minute");
  // Half an hour later it goes back to waiting for Drive.
  now += 31 * 60_000;
  await checkSheetIfDue(principal.workspaceId);
  const after = world.google.reads;
  now += 61_000;
  await checkSheetIfDue(principal.workspaceId);
  assert.equal(world.google.reads, after);
});

test("a photo uploaded on the Sheet page is ready at once: nothing is copied from Drive", async (t) => {
  t.after(() => { Date.now = realNow; });
  Date.now = () => now;
  const { world, principal } = await setUp("ws_sheet_9");
  const stage = await startSheetUpload(principal, { name: "dish.jpg", mimeType: "image/jpeg", size: 6 });
  await world.publishing.advanceParts(principal, stage.id, [{ offset: 0, byteSize: 4 }, { offset: 4, byteSize: 2 }]);
  world.files.push({ id: "file_dish", name: "dish.jpg", mimeType: "image/jpeg", size: 6, version: "v1", content: "abcdef", parents: ["media"] });
  assert.deepEqual(await finishSheetUpload(principal, stage.id, { driveFileId: "file_dish" }), { fileId: "file_dish", name: "dish.jpg" });
  world.grid.push(row({ app: "Instagram", account: "Saffron Table (Instagram)", media: "dish.jpg" }));
  await checkSheet(principal.workspaceId, { force: true });
  assert.deepEqual(world.stored, [], "no part was downloaded from Drive");
  assert.equal([...world.uploads.values()][0].fileName, "stored-dish.jpg");
  // A file outside the Media folder isn't accepted.
  world.files.push({ id: "file_other", name: "x.jpg", size: 6, version: "v1", parents: ["elsewhere"] });
  await assert.rejects(finishSheetUpload(principal, stage.id, { driveFileId: "file_other" }), /Media folder/);
});

test("big media is copied several parts at a time", async (t) => {
  t.after(() => { Date.now = realNow; });
  Date.now = () => now;
  const { world, principal } = await setUp("ws_sheet_10");
  let inFlight = 0;
  let most = 0;
  const download = world.google.downloadRange;
  world.google.downloadRange = async (...args) => {
    inFlight += 1;
    most = Math.max(most, inFlight);
    await new Promise((resolve) => setTimeout(resolve, 5));
    inFlight -= 1;
    return download(...args);
  };
  sheetTestHooks.use({ google: world.google });
  world.files.push({ id: "file_clip", name: "clip.mp4", mimeType: "video/mp4", size: 22, version: "v1", content: "0123456789abcdefghijkl" });
  world.grid.push(row({ app: "Instagram", account: "Saffron Table (Instagram)", media: "clip.mp4" }));
  await checkSheet(principal.workspaceId, { force: true });
  assert.equal(most, 4);
  assert.equal(world.stored.map(([, text]) => text).join(""), "0123456789abcdefghijkl");
  assert.equal(world.uploads.size, 1);
});

test("the Media dropdown lists the folder's photos and videos, newest first", async (t) => {
  t.after(() => { Date.now = realNow; });
  Date.now = () => now;
  const { world, principal } = await setUp("ws_sheet_11");
  world.files.push(
    { id: "a", name: "old.jpg", size: 1, version: "2026-11-01T00:00:00Z" },
    { id: "b", name: "new.mp4", size: 1, version: "2026-12-01T00:00:00Z" },
    { id: "c", name: "notes.txt", size: 1, version: "2026-12-02T00:00:00Z" },
  );
  await checkSheet(principal.workspaceId, { force: true });
  assert.deepEqual(world.google.lists.mediaNames, ["new.mp4", "old.jpg"]);
  // Unchanged: the lists aren't rewritten.
  world.google.lists = null;
  await checkSheet(principal.workspaceId, { force: true });
  assert.equal(world.google.lists, null);
  world.files.push({ id: "d", name: "today.png", size: 1, version: "2026-12-04T00:00:00Z" });
  await checkSheet(principal.workspaceId, { force: true });
  assert.deepEqual(world.google.lists.mediaNames, ["today.png", "new.mp4", "old.jpg"]);
  assert.equal(world.google.lookRefreshed, undefined, "a new sheet already has the current look");
});

test("an older sheet gets the new dropdowns and colours once", async (t) => {
  t.after(() => { Date.now = realNow; });
  Date.now = () => now;
  const world = fakeWorld();
  world.google.makeOldSheet = true;
  sheetTestHooks.use({ publishing: world.publishing, google: world.google, now: () => now });
  const principal = { workspaceId: "ws_sheet_12", userId: "user_owner", name: "Owner" };
  await saveSheetsConnection(principal, { email: "owner@example.com", accessToken: "token", refreshToken: "refresh", expiresIn: 3600 });
  await createPostingSheet(principal, { companyName: "Saffron", timeZone: "Asia/Kolkata" });
  await checkSheet(principal.workspaceId, { force: true });
  await checkSheet(principal.workspaceId, { force: true });
  assert.equal(world.google.lookRefreshed, 1);
});

test("if Google refuses the new look, the Sheet page says so", async (t) => {
  t.after(() => { Date.now = realNow; });
  Date.now = () => now;
  const world = fakeWorld();
  world.google.makeOldSheet = true;
  world.google.refreshSheetLook = async () => { throw new Error("Google couldn't do that: Invalid requests[9]."); };
  sheetTestHooks.use({ publishing: world.publishing, google: world.google, now: () => now });
  const principal = { workspaceId: "ws_sheet_13", userId: "user_owner", name: "Owner" };
  await saveSheetsConnection(principal, { email: "owner@example.com", accessToken: "token", refreshToken: "refresh", expiresIn: 3600 });
  await createPostingSheet(principal, { companyName: "Saffron", timeZone: "Asia/Kolkata" });
  const result = await checkSheet(principal.workspaceId, { force: true });
  assert.match(result.lastCheck.warning, /dropdowns and colours couldn't be updated: Google couldn't do that/);
});

const member = (name, email) => ({ userId: `u_${email.split("@")[0]}`, name, email });

test("each member's own Google account opens the sheet, Media and only their own folder", async () => {
  const { world, principal } = await setUp("ws_sheet_sharing");
  const ws = principal.workspaceId;
  const owner = { ...member("Owner", "owner@example.com"), manager: true };
  const boss = { ...member("Boss", "boss@tinitiateai.com"), manager: true };
  const riya = member("Riya", "Riya@TinitiateAI.com");
  const arun = member("Arun", "arun@tinitiateai.com");
  world.team.members = [owner, boss, riya, arun];
  world.google.noGoogle.add("arun@tinitiateai.com");
  await syncCompanyDriveSharing(ws);
  const files = (email) => [...(world.google.shared.get(email) || [])].sort();
  const folderOf = (name) => world.google.folders.get(`f1/${name}`).id;

  // No access by link: closed on the folder and the sheet, once.
  assert.deepEqual(world.google.links, ["folder", "sheet1"]);
  // The sheet and Media are kept inside the company folder.
  assert.deepEqual(world.google.placed.slice(0, 2), [["sheet1", "folder"], ["media", "folder"]]);
  // A folder with each person's name, in Team.
  assert.deepEqual([...world.google.folders.keys()], ["folder/Team", "f1/Owner", "f1/Boss", "f1/Riya", "f1/Arun"]);
  // Riya: the sheet, Media and her own folder. Not Arun's, not the whole company folder.
  assert.deepEqual(files("riya@tinitiateai.com"), [folderOf("Riya"), "media", "sheet1"].sort());
  // A Workspace Owner: the whole company folder. The Google account it belongs to: nothing to share.
  assert.deepEqual(files("boss@tinitiateai.com"), ["folder"]);
  assert.equal(world.google.shared.has("owner@example.com"), false);
  let mine = await myDriveFolders({ workspaceId: ws, userId: arun.userId, name: "Arun", email: arun.email });
  assert.deepEqual({ email: mine.email, access: mine.access, company: mine.company }, { email: "arun@tinitiateai.com", access: "no_google", company: "" });

  // Arun gives his Gmail: shared with it at once.
  await setDriveEmail(ws, arun.userId, "Arun.K@gmail.com");
  assert.deepEqual(files("arun.k@gmail.com"), [folderOf("Arun"), "media", "sheet1"].sort());
  mine = await myDriveFolders({ workspaceId: ws, userId: arun.userId, name: "Arun", email: arun.email });
  assert.deepEqual({ email: mine.email, access: mine.access, chosen: mine.chosen }, { email: "arun.k@gmail.com", access: "shared", chosen: true });
  const bossView = await myDriveFolders({ workspaceId: ws, userId: boss.userId, name: "Boss", email: boss.email });
  assert.equal(bossView.company, "https://drive.google.com/drive/folders/folder", "Workspace Owners see the Company folder");

  // Riya switches to her Gmail: the work address loses everything.
  await setDriveEmail(ws, riya.userId, "riya@gmail.com");
  assert.equal(world.google.shared.has("riya@tinitiateai.com"), false);
  assert.deepEqual(files("riya@gmail.com"), [folderOf("Riya"), "media", "sheet1"].sort());

  // The team list for whoever manages the team.
  const list = await driveTeam(ws);
  assert.deepEqual(list.map((item) => [item.name, item.email, item.access]), [["Arun", "arun.k@gmail.com", "shared"], ["Boss", "boss@tinitiateai.com", "shared"], ["Owner", "owner@example.com", "owner"], ["Riya", "riya@gmail.com", "shared"]]);

  // Only members, and only real emails.
  await assert.rejects(() => setDriveEmail(ws, "u_stranger", "x@gmail.com"), /Publishing access/);
  await assert.rejects(() => setDriveEmail(ws, riya.userId, "not an email"), /Google account's email/);

  // What Riya saves goes into her folder.
  await saveToCompanyDrive(ws, ["Personas", "Chef Ravi"], [{ name: "a.jpg", mimeType: "image/jpeg", bytes: Buffer.from("x") }], { member: riya });
  assert.equal(world.google.uploads[0].parentId, world.google.folders.get(`${world.google.folders.get(`${folderOf("Riya")}/Personas`).id}/Chef Ravi`).id);

  // Riya leaves: her Google account loses it all. Boss stops being an owner: only what's theirs.
  world.team.members = [owner, { ...boss, manager: false }, arun];
  await syncCompanyDriveSharing(ws);
  assert.equal(world.google.shared.has("riya@gmail.com"), false);
  assert.deepEqual(files("boss@tinitiateai.com"), [folderOf("Boss"), "media", "sheet1"].sort());
  assert.equal(world.google.links.length, 2, "link access is closed once");

  // The regular check waits an hour between runs.
  world.team.members = [owner, arun, member("Neha", "neha@tinitiateai.com")];
  await syncCompanyDriveSharingIfDue(ws);
  assert.equal(world.google.folders.has("f1/Neha"), false);
  now += 61 * 60_000;
  await syncCompanyDriveSharingIfDue(ws);
  assert.equal(world.google.folders.has("f1/Neha"), true);
});

test("photos in someone's own folder show in the Media dropdown and can be posted", async (t) => {
  t.after(() => { Date.now = realNow; });
  Date.now = () => now;
  const { world, principal } = await setUp("ws_sheet_my_folder", (fresh) => {
    fresh.team.members = [member("Riya", "riya@tinitiateai.com")];
  });
  await syncCompanyDriveSharing(principal.workspaceId);
  const riyaFolder = world.google.folders.get("f1/Riya").id;
  world.google.memberFiles.set(riyaFolder, [{ id: "riya_pic", name: "diwali.jpg", mimeType: "image/jpeg", size: 6, version: "2026-12-05T10:00:00.000Z", parents: ["sub"], content: "abcdef" }]);
  world.files.push({ id: "media_pic", name: "menu.jpg", mimeType: "image/jpeg", size: 6, version: "2026-12-04T10:00:00.000Z", parents: ["media"], content: "ghijkl" });
  world.google.getDriveFile = async (_token, id) => [...world.files, ...world.google.memberFiles.get(riyaFolder)].find((file) => file.id === id);
  world.google.downloadRange = async (_token, id, start, end) => Buffer.from([...world.files, ...world.google.memberFiles.get(riyaFolder)].find((file) => file.id === id).content.slice(start, end + 1));
  sheetTestHooks.use({ google: { getDriveFile: world.google.getDriveFile, downloadRange: world.google.downloadRange } });
  world.grid.push(row({ media: "diwali.jpg" }));
  const result = await checkSheet(principal.workspaceId, { force: true });
  assert.deepEqual(world.google.lists.mediaNames, ["diwali.jpg", "menu.jpg"], "both folders are in the dropdown, newest first");
  assert.equal(result.lastCheck.ok, true, result.lastCheck.error);
});

test("the Who dropdown lists the team, and a row's post is by the person it names", async (t) => {
  t.after(() => { Date.now = realNow; });
  Date.now = () => now;
  const { world, principal } = await setUp("ws_sheet_who", (fresh) => {
    fresh.team.members = [member("Riya Sharma", "riya@tinitiateai.com"), member("Arun", "arun@tinitiateai.com")];
  });
  world.grid.push(row({ who: "riya sharma" }), row({ text: "No name" }));
  const result = await checkSheet(principal.workspaceId, { force: true });
  assert.equal(result.lastCheck.ok, true, result.lastCheck.error);
  assert.deepEqual(world.google.created.people, ["Arun", "Riya Sharma"], "the new sheet starts with the team in Who");
  const [byRiya, byNobody] = world.uploads.values();
  assert.deepEqual([byRiya.createdByUserId, byRiya.createdByName], ["u_riya", "Riya Sharma"]);
  assert.equal(byNobody.createdByUserId, "user_owner", "no Who: the person who connected Google");
});
