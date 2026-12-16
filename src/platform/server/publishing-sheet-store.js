// Posting from a Google Sheet, per workspace: the Google connection, the
// posting sheet, and what each check found. A check reads the sheet, copies
// any new photos and videos from its Media folder into private storage,
// schedules every Ready row in Publishing, and writes each row's status back.
//
// Checks run when the Sheet page opens, when someone presses Check now, as
// soon as Google Drive says the sheet changed (a watch on the file), as soon
// as one of its posts is posted or fails, and every minute or few while the
// desktop helper is on (its regular call to the server starts them). One
// check runs at a time per workspace; a change during a check runs one more.

import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import path from "node:path";
import { DurableDocumentStore } from "../../../lib/durable-document-store.ts";
import {
  accountLabels,
  applySheetResults,
  driveFileId,
  mapHeader,
  planSheet,
  readSheetRows,
  rowStatus,
  rowsFromExcel,
  sheetCounts,
  SHEET_APPS,
  MAX_SHEET_ROWS,
  SheetInputError,
  sheetLocale,
} from "../sheets/sheet-model.js";
import { APP_LABELS, mediaKindOf, validTimeZone } from "../../../services/publishing/queue-runner/shared/personas.js";
import * as sheetsApi from "./google-sheets-api.js";
import { applyCells, fillCells, instantTextCells, lastFilledRow, savedFor, textKey, textRows, wordsHash } from "../studio/sheet-fill.js";
import { readPostText } from "../studio/studio-model.js";
import { savedPostsLookup, updateSavedWords } from "./studio-records.js";
import { decryptGoogleToken, encryptGoogleToken, googleConnectionConfiguration, publicSiteOrigin, refreshGoogleGrant } from "./phone-front-desk-google.js";
import { finishStagedMedia } from "./publishing-staged-media.js";
import {
  advanceCentralStagedUploadParts,
  createCentralStagedUpload,
  createCentralUploads,
  deleteCentralUpload,
  getCentralStagedUpload,
  publishingWorkspaceSnapshot,
  updateCentralUpload,
} from "./publishing-central-store.js";
import { authorizeSupabaseJobArtifactPartUploads, storeSupabaseJobArtifactPart, verifySupabaseJobArtifactPartUploads } from "./supabase-job-control.js";
import { labelSheetUploads } from "./personas-store.js";

const DOCUMENT_PREFIX = "platform.publishing-sheet.v1";
/** A check holds the workspace's sheet for at most this long. */
const LEASE_MS = 90_000;
/** Automatic checks (from the desktop helper) at most this often… */
export const AUTO_CHECK_MS = 60_000;
/** …or this often while Google Drive tells us about each change. */
export const WATCHED_CHECK_MS = 5 * 60_000;
/** Post text formulas go down to this row at most (a new sheet has 1,000 rows). */
const TEXT_ROWS_MAX = 1000;
/** Drive watches on a file last at most a day; renewed when this much is left. */
const WATCH_MS = 24 * 60 * 60_000;
const WATCH_RENEW_MS = 3 * 60 * 60_000;
const WATCH_RETRY_MS = 6 * 60 * 60_000;
/** Media parts copied from Drive at the same time. */
const PARALLEL_PARTS = 4;
/** Copies of media no row uses yet (uploaded on the Sheet page, say) are kept this long. */
const MEDIA_KEEP_MS = 7 * 24 * 60 * 60_000;
/** Time a check may spend copying media; big videos continue on the next check. */
const MEDIA_BUDGET_MS = 20_000;
const MAX_MEDIA_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_PROBLEMS = 60;

const stores = new Map();

let publishing = {
  snapshot: publishingWorkspaceSnapshot,
  createUploads: createCentralUploads,
  updateUpload: updateCentralUpload,
  deleteUpload: deleteCentralUpload,
  createStage: createCentralStagedUpload,
  getStage: getCentralStagedUpload,
  storePart: storeSupabaseJobArtifactPart,
  advanceParts: advanceCentralStagedUploadParts,
  authorizeParts: authorizeSupabaseJobArtifactPartUploads,
  verifyParts: verifySupabaseJobArtifactPartUploads,
  finishStaged: finishStagedMedia,
  labelUploads: labelSheetUploads,
};
let google = { ...sheetsApi, refresh: refreshGoogleGrant };
// Who the company's Drive folder is shared with (loaded only when needed).
let team = { members: async (workspaceId) => (await import("./workspace-team-store.js")).driveTeamMembers(workspaceId) };
let clock = () => Date.now();

export const sheetTestHooks = {
  use({ publishing: fakePublishing, google: fakeGoogle, team: fakeTeam, now } = {}) {
    if (fakePublishing) publishing = { ...publishing, ...fakePublishing };
    if (fakeGoogle) google = { ...google, ...fakeGoogle };
    if (fakeTeam) team = { ...team, ...fakeTeam };
    if (now) clock = now;
    stores.clear();
  },
};

function emptyDocument() {
  return { version: 1, google: null, sheet: null, rows: {}, media: {}, accountsKey: "", lastCheck: null, lease: null, lastAttemptAt: null, again: false, watch: null, sharing: {}, sharingAt: null, sharingProblem: "", linkClosed: false, memberFolders: {}, driveEmails: {} };
}

function coerceDocument(value) {
  const document = value && typeof value === "object" ? value : {};
  const object = (item) => (item && typeof item === "object" && !Array.isArray(item) ? item : {});
  return {
    version: 1,
    google: document.google && typeof document.google === "object" ? document.google : null,
    sheet: document.sheet && typeof document.sheet === "object" && document.sheet.spreadsheetId ? document.sheet : null,
    rows: object(document.rows),
    media: object(document.media),
    accountsKey: String(document.accountsKey || ""),
    lastCheck: document.lastCheck && typeof document.lastCheck === "object" ? document.lastCheck : null,
    lease: typeof document.lease === "string" ? document.lease : null,
    lastAttemptAt: typeof document.lastAttemptAt === "string" ? document.lastAttemptAt : null,
    again: document.again === true,
    watch: document.watch && typeof document.watch === "object" ? document.watch : null,
    sharing: object(document.sharing),
    sharingAt: typeof document.sharingAt === "string" ? document.sharingAt : null,
    sharingProblem: String(document.sharingProblem || ""),
    linkClosed: document.linkClosed === true,
    memberFolders: object(document.memberFolders),
    driveEmails: object(document.driveEmails),
    busyUntil: typeof document.busyUntil === "string" ? document.busyUntil : null,
    textsKey: String(document.textsKey || ""),
    autoText: object(document.autoText),
  };
}

function storeFor(workspaceId) {
  if (!workspaceId) throw new SheetInputError("A workspace is required.");
  if (!stores.has(workspaceId)) {
    const directory = process.env.PUBLISHING_SHEET_DATA_DIR?.trim() || path.join(process.cwd(), "data", "publishing-sheet");
    const file = path.join(directory, `${createHash("sha256").update(workspaceId).digest("hex")}.json`);
    stores.set(workspaceId, new DurableDocumentStore(`${DOCUMENT_PREFIX}/${workspaceId}`, file, emptyDocument, coerceDocument));
  }
  return stores.get(workspaceId);
}

const iso = (timestamp) => new Date(timestamp).toISOString();
const message = (error, fallback) => (error instanceof Error && error.message ? error.message : fallback);

/** Posts from the sheet are made as the person who connected Google. */
function sheetPrincipal(workspaceId, document) {
  return { workspaceId, userId: document.google.userId, name: "Google Sheet", email: "" };
}

// ---------------------------------------------------------------------------
// The Google connection

export function pickerSettings() {
  const apiKey = String(process.env.GOOGLE_PICKER_API_KEY || "").trim();
  const appId = String(process.env.GOOGLE_CLOUD_PROJECT_NUMBER || "").trim();
  return apiKey && /^\d{6,20}$/.test(appId) ? { apiKey, appId } : null;
}

async function accessToken(workspaceId) {
  const store = storeFor(workspaceId);
  const document = await store.read();
  if (!document.google) throw new SheetInputError("Connect Google first.", 409);
  if (document.google.accessToken && Date.parse(document.google.expiresAt) > clock() + 60_000) {
    return decryptGoogleToken(document.google.accessToken);
  }
  let refreshed;
  try {
    refreshed = await google.refresh(decryptGoogleToken(document.google.refreshToken));
  } catch (error) {
    await store.mutate((current) => {
      if (current.google) current.google.problem = "Google access expired or was removed. Connect Google again.";
    });
    throw Object.assign(new Error("Google access expired or was removed. Connect Google again on the Sheet page."), { status: 401, cause: error });
  }
  await store.mutate((current) => {
    if (!current.google) return;
    current.google.accessToken = encryptGoogleToken(refreshed.accessToken);
    if (refreshed.refreshToken) current.google.refreshToken = encryptGoogleToken(refreshed.refreshToken);
    current.google.expiresAt = iso(clock() + refreshed.expiresIn * 1000);
    current.google.problem = "";
  });
  return refreshed.accessToken;
}

/** Saves the Google account someone just connected. A different Google account can't reach the old sheet. */
export async function saveSheetsConnection(principal, grant) {
  await storeFor(principal.workspaceId).mutate((document) => {
    const changedAccount = document.google && document.google.email !== grant.email;
    document.google = {
      email: grant.email,
      userId: principal.userId,
      connectedAt: iso(clock()),
      refreshToken: encryptGoogleToken(grant.refreshToken),
      accessToken: encryptGoogleToken(grant.accessToken),
      expiresAt: iso(clock() + grant.expiresIn * 1000),
      problem: "",
    };
    if (changedAccount) Object.assign(document, { sheet: null, rows: {}, media: {}, accountsKey: "", lastCheck: null, sharing: {}, sharingAt: null, linkClosed: false, memberFolders: {} });
  });
}

/** Forgets Google and the sheet. Posts already scheduled stay in Publishing. */
export async function disconnectSheets(principal) {
  const document = await storeFor(principal.workspaceId).read();
  if (document.watch?.channelId && document.watch?.resourceId) {
    try { await google.stopWatch(await accessToken(principal.workspaceId), document.watch); } catch { /* it expires within a day anyway */ }
  }
  if (document.google?.refreshToken) {
    try { await google.revokeGoogleToken(decryptGoogleToken(document.google.refreshToken)); } catch { /* already gone */ }
  }
  await storeFor(principal.workspaceId).mutate((current) => Object.assign(current, emptyDocument()));
  return sheetOverview(principal.workspaceId);
}

/** What the Sheet page shows. */
export async function sheetOverview(workspaceId) {
  const document = await storeFor(workspaceId).read();
  const sheet = document.sheet;
  return {
    configured: googleConnectionConfiguration().configured,
    picker: Boolean(pickerSettings()),
    google: document.google ? { email: document.google.email, connectedAt: document.google.connectedAt, problem: document.google.problem || "" } : null,
    sheet: sheet ? {
      url: sheet.url,
      title: sheet.title,
      timeZone: sheet.timeZone,
      folderUrl: sheet.folderUrl,
      mediaFolderUrl: sheet.mediaFolderUrl,
      createdAt: sheet.createdAt,
    } : null,
    lastCheck: document.lastCheck,
    checking: Boolean(document.lease && Date.parse(document.lease) > clock()),
    // Google Drive tells AgenticThat about each change to the sheet.
    live: watchActive(document),
    // Who the company's AgenticThat folder is shared with.
    sharing: sharingSummary(document),
    autoCheckMinutes: (watchActive(document) ? WATCHED_CHECK_MS : AUTO_CHECK_MS) / 60_000,
  };
}

/** A short-lived Google token for the file picker and uploads into the Media folder. */
export async function browserGoogleAccess(workspaceId) {
  const document = await storeFor(workspaceId).read();
  if (!document.sheet) throw new SheetInputError("Make the posting sheet first.", 409);
  const token = await accessToken(workspaceId);
  return { token, mediaFolderId: document.sheet.mediaFolderId, folderId: document.sheet.folderId, picker: pickerSettings() };
}

// ---------------------------------------------------------------------------
// Making the sheet

/** What the dropdown lists hold; when it changes, they're rewritten. */
function accountsKeyOf(labels, mediaNames = [], people = []) {
  return createHash("sha256").update(JSON.stringify([[...labels.values()].sort(), SHEET_APPS, mediaNames, people, sheetsApi.SHEET_LOOK_VERSION])).digest("hex").slice(0, 16);
}

/** The team for the Who dropdown: each person's name (their email if no name). */
async function teamPeople(workspaceId) {
  try {
    const members = await team.members(workspaceId);
    return members.map((member) => ({ userId: member.userId, name: String(member.name || member.email || "").trim() })).filter((member) => member.name);
  } catch (error) {
    console.warn("The team couldn't be read for the Who column", message(error, ""));
    return [];
  }
}

const peopleNames = (people) => [...new Set(people.map((person) => person.name))].sort((a, b) => a.localeCompare(b));

/** The Media folder's photos and videos for the Media dropdown, newest first, each name once. */
function mediaNamesOf(files) {
  const names = [];
  const seen = new Set();
  for (const file of [...files].sort((a, b) => b.version.localeCompare(a.version))) {
    if (!mediaKindOf(file.name) || seen.has(file.name.toLowerCase())) continue;
    seen.add(file.name.toLowerCase());
    names.push(file.name);
  }
  return names;
}

export async function createPostingSheet(principal, { companyName, timeZone, language }) {
  const store = storeFor(principal.workspaceId);
  const document = await store.read();
  if (!document.google) throw new SheetInputError("Connect Google first.", 409);
  if (document.sheet) throw new SheetInputError("This workspace already has a posting sheet.", 409);
  const zone = validTimeZone(timeZone);
  const token = await accessToken(principal.workspaceId);
  const { accounts } = await publishing.snapshot(principal.workspaceId);
  const labels = accountLabels(accounts);
  const apps = SHEET_APPS.filter((app) => accounts.some((account) => account.platform === app));
  const people = peopleNames(await teamPeople(principal.workspaceId));
  const sheet = await google.createPostingSheet(token, { companyName, timeZone: zone, locale: sheetLocale(language), accountLabels: [...labels.values()], apps: apps.length ? apps : SHEET_APPS, people });
  await store.mutate((current) => {
    current.sheet = { ...sheet, createdAt: iso(clock()), createdByUserId: principal.userId };
    current.rows = {};
    current.media = {};
    current.accountsKey = accountsKeyOf(labels, [], people);
    current.lastCheck = null;
    current.sharing = {};
    current.sharingAt = null;
    current.linkClosed = false;
    current.memberFolders = {};
  });
  // The team's folders and sharing follow when the Sheet page loads next
  // (right after this), so making the sheet stays quick.
  return sheetOverview(principal.workspaceId);
}

/** Adds the posts from an Excel or CSV file to the sheet, with Ready unticked. */
export async function importRowsToSheet(principal, grid) {
  const rows = rowsFromExcel(grid);
  const document = await storeFor(principal.workspaceId).read();
  if (!document.sheet) throw new SheetInputError("Make the posting sheet first.", 409);
  const token = await accessToken(principal.workspaceId);
  // An older sheet gets its new columns first, so the rows land in the right ones.
  if ((document.sheet.lookVersion || 1) < sheetsApi.SHEET_LOOK_VERSION) {
    await google.refreshSheetLook(token, document.sheet.spreadsheetId);
    await storeFor(principal.workspaceId).mutate((current) => { if (current.sheet) current.sheet.lookVersion = sheetsApi.SHEET_LOOK_VERSION; });
  }
  const { postsTitle, values } = await google.readPostingSheet(token, document.sheet.spreadsheetId, document.sheet.postsSheetId);
  // Into the first free row: the Post text formulas in empty rows don't count as filled.
  const start = lastFilledRow(values, mapHeader(values[0] || []).text) + 1;
  if (start + rows.length - 1 <= TEXT_ROWS_MAX) await google.writeRows(token, document.sheet.spreadsheetId, postsTitle, start, rows);
  else await google.appendRows(token, document.sheet.spreadsheetId, postsTitle, rows);
  return { added: rows.length };
}

// ---------------------------------------------------------------------------
// Media: the Media column names a file in the Media folder (or a Drive link).

function mediaRecord(media) {
  if (/\.hei[cf]$/i.test(media.originalName) || /^image\/hei[cf]/i.test(media.mimeType)) {
    throw new SheetInputError("iPhone HEIC photos can't be posted. Save it as JPG first.");
  }
  const kind = mediaKindOf(media.originalName);
  if (!kind) throw new SheetInputError("Use a photo (JPG, PNG or WebP) or a video (MP4, MOV or WebM).");
  return {
    name: String(media.originalName).slice(0, 200),
    kind,
    fileName: media.fileName,
    mimeType: media.mimeType,
    extension: path.extname(media.fileName || media.originalName).toLowerCase(),
    size: media.size,
    artifact: media.artifact,
  };
}

/** Which Drive file each row's Media means; rows that can't be posted get a problem. */
async function matchMedia(token, document, rows, isLocked, folderFiles) {
  const wanted = rows.filter((row) => row.ready && !row.problem && row.mediaName && !isLocked(row));
  if (!wanted.length) return [];
  const linked = new Map();
  const files = new Map();
  const hint = pickerSettings() ? ' (or, if you added it in Google Drive, press "Allow new files" on the Sheet page)' : " (upload it on the Sheet page)";
  for (const row of wanted) {
    const linkId = driveFileId(row.mediaName);
    let file;
    if (linkId) {
      if (!linked.has(linkId)) linked.set(linkId, await google.getDriveFile(token, linkId).catch(() => null));
      file = linked.get(linkId);
      if (!file || file.trashed) {
        row.media = { problem: "AgenticThat can't open that Drive link. Put the file in the Media folder and write its name instead." };
        continue;
      }
    } else {
      const name = row.mediaName.toLowerCase();
      file = folderFiles.filter((item) => item.name.toLowerCase() === name).sort((a, b) => b.version.localeCompare(a.version))[0];
      if (!file) {
        row.media = { problem: `"${row.mediaName}" isn't in the Media folder${hint}.` };
        continue;
      }
    }
    if (!mediaKindOf(file.name)) {
      row.media = { problem: `"${file.name}" isn't a photo (JPG, PNG, WebP) or video (MP4, MOV, WebM).` };
      continue;
    }
    if (file.size > MAX_MEDIA_BYTES) {
      row.media = { problem: `"${file.name}" is larger than 2 GB.` };
      continue;
    }
    const cached = document.media[file.id];
    if (cached?.record && cached.version === file.version) {
      row.media = { fileId: file.id, version: file.version, record: cached.record };
    } else if (cached?.error && cached.version === file.version) {
      row.media = { problem: `"${file.name}" couldn't be copied from Drive: ${cached.error}` };
    } else {
      row.media = { fileId: file.id, version: file.version, percent: cached?.version === file.version && file.size ? (cached.offset / file.size) * 100 : 0 };
      files.set(file.id, file);
    }
  }
  return [...files.values()];
}

/** Copies one Drive file into private storage, a part at a time, until done or out of time. */
async function copyMedia(workspaceId, principal, token, file, deadline) {
  const store = storeFor(workspaceId);
  let entry = (await store.read()).media[file.id];
  if (!entry || entry.version !== file.version || entry.error) {
    entry = { version: file.version, name: file.name, size: file.size, stageId: null, offset: 0, startedAt: iso(clock()) };
  }
  let stage = null;
  if (entry.stageId) stage = await publishing.getStage(workspaceId, entry.stageId).catch(() => null);
  if (!stage) {
    const created = await publishing.createStage(principal, { originalName: file.name, mimeType: file.mimeType, size: file.size });
    stage = { id: created.id, fileName: created.fileName, chunkSize: created.chunkSize, offset: 0, size: file.size, mimeType: file.mimeType };
    entry = { ...entry, stageId: created.id, offset: 0 };
  }
  const save = () => store.mutate((current) => { current.media[file.id] = { ...entry }; });
  let offset = stage.offset;
  while (offset < file.size && clock() < deadline) {
    // A few parts at once: each is downloaded from Drive and stored side by side, then recorded in order.
    const starts = [];
    for (let start = offset; start < file.size && starts.length < PARALLEL_PARTS; start += stage.chunkSize) starts.push(start);
    const parts = await Promise.all(starts.map(async (start) => {
      const end = Math.min(file.size, start + stage.chunkSize) - 1;
      const bytes = await google.downloadRange(token, file.id, start, end);
      if (bytes.length !== end - start + 1) throw new Error("Drive sent part of the file with the wrong size.");
      return publishing.storePart(bytes, {
        workspaceId,
        fileName: stage.fileName,
        mimeType: file.mimeType || stage.mimeType || "application/octet-stream",
        index: start / stage.chunkSize,
        offset: start,
      });
    }));
    const advanced = await publishing.advanceParts(principal, stage.id, parts);
    offset = Number(advanced.offset);
    entry = { ...entry, offset };
    await save();
  }
  if (offset < file.size) return false;
  const record = mediaRecord(await publishing.finishStaged(principal, stage.id));
  entry = { ...entry, offset, record, stageId: null, doneAt: iso(clock()), keepUntil: iso(clock() + MEDIA_KEEP_MS) };
  await save();
  return true;
}

// ---------------------------------------------------------------------------
// Posts saved from Create: their words, for rows that pick their picture.

/** The Media folder's files, and those in its folders (one level: "<Business> posts"). */
async function mediaFolderFiles(token, mediaFolderId) {
  const top = await google.listMediaFiles(token, mediaFolderId);
  const files = top.filter((item) => item.mimeType !== "application/vnd.google-apps.folder");
  const folders = top.filter((item) => item.mimeType === "application/vnd.google-apps.folder").slice(0, 25);
  for (const folder of folders) {
    try {
      files.push(...(await google.listMediaFiles(token, folder.id)).filter((item) => item.mimeType !== "application/vnd.google-apps.folder"));
    } catch (error) {
      console.warn("A folder in Media couldn't be read", message(error, ""));
    }
  }
  return files;
}

/**
 * Instant text (sheet-fill.js): the hidden Post texts tab is kept up to date,
 * empty Post text cells get the formula, shown words become plain text, and a
 * row whose Media or App changed gets the formula back. Only for sheets with
 * posts saved from Create.
 */
async function instantText(workspaceId, token, document, read, parsed, filled) {
  const columns = parsed.columns;
  if ([columns.text, columns.media, columns.app].some((index) => index === undefined)) return;
  const store = storeFor(workspaceId);
  const { spreadsheetId } = document.sheet;
  const rows = textRows(await savedPostsLookup(workspaceId), SHEET_APPS, APP_LABELS);
  if (!rows.length) return;
  const key = createHash("sha256").update(JSON.stringify(rows)).digest("base64url");
  if (key !== document.textsKey) {
    await google.writeTexts(token, spreadsheetId, rows);
    await store.mutate((current) => { current.textsKey = key; });
  }
  const last = Math.min(TEXT_ROWS_MAX, Math.max(100, lastFilledRow(read.values, columns.text) + 100));
  const formulas = await google.readTextFormulas(token, spreadsheetId, read.postsTitle, columns.text, 2, last);
  // Words the slower fill wrote just now count as filled in, too.
  const marks = { ...document.autoText };
  for (const cell of filled) {
    if (cell.column !== columns.text) continue;
    const row = parsed.rows.find((item) => item.number === cell.row);
    const cells = read.values[cell.row - 1] || [];
    if (row?.rowId) marks[row.rowId] = { pair: textKey(cells[columns.media], cells[columns.app]), hash: wordsHash(cell.value) };
  }
  const plan = instantTextCells({ values: read.values, formulas, columns, rows: parsed.rows, marks, first: 2, last });
  if (plan.words.length) await google.writeCells(token, spreadsheetId, read.postsTitle, plan.words, { raw: true });
  if (plan.formulas.length) await google.writeCells(token, spreadsheetId, read.postsTitle, plan.formulas);
  Object.assign(marks, plan.marks);
  const live = new Set(parsed.rows.map((row) => row.rowId).filter(Boolean));
  const kept = Object.fromEntries(Object.entries(marks).filter(([rowId, mark]) => mark && live.has(rowId)));
  if (JSON.stringify(kept) !== JSON.stringify(document.autoText)) await store.mutate((current) => { current.autoText = kept; });
}

async function fillSavedText(workspaceId, token, parsed, folderFiles) {
  const wanting = parsed.rows.filter((row) => !row.empty && !row.text && row.mediaName);
  if (!wanting.length) return [];
  const lookup = await savedPostsLookup(workspaceId);
  // A .txt edited in Drive: its new words are used.
  const checked = new Set();
  for (const row of wanting) {
    const record = savedFor(row.mediaName, lookup);
    if (!record?.txtFileId || checked.has(record.fileId)) continue;
    checked.add(record.fileId);
    const txt = folderFiles.find((file) => file.id === record.txtFileId);
    if (!txt?.version || txt.version === record.txtVersion) continue;
    try {
      const { bytes } = await google.downloadFile(token, txt.id);
      const words = readPostText(bytes.toString("utf8"));
      if (words) {
        record.captions = words.captions;
        await updateSavedWords(workspaceId, record.fileId, { captions: words.captions, alt: words.alt, txtVersion: txt.version });
      }
    } catch (error) {
      console.warn("A saved post's text file couldn't be read", message(error, ""));
    }
  }
  return fillCells(parsed.rows, parsed.columns, lookup);
}

// ---------------------------------------------------------------------------
// A check

async function runActions(principal, actions, people = []) {
  const results = [];
  // A row's Who names the person the post is by: it's theirs in Publishing.
  const byName = new Map(people.map((person) => [person.name.toLowerCase(), person]));
  for (const action of actions) {
    try {
      if (action.type === "delete") {
        await publishing.deleteUpload(principal, action.uploadId).catch((error) => {
          if (!/not found|no longer/i.test(error?.message || "")) throw error;
        });
        results.push({ type: "delete", rowId: action.rowId, gone: Boolean(action.gone) });
      } else if (action.type === "update") {
        await publishing.updateUpload(principal, action.uploadId, action.input);
        results.push({ type: "update", rowId: action.rowId, fingerprint: action.fingerprint });
      } else if (action.type === "create") {
        const person = action.who ? byName.get(action.who.toLowerCase()) : null;
        const actor = person ? { ...principal, userId: person.userId, name: person.name } : principal;
        const [upload] = await publishing.createUploads(actor, [action.input]);
        results.push({ type: "create", rowId: action.rowId, uploadId: upload.id, attempt: action.attempt, fingerprint: action.fingerprint });
      }
    } catch (error) {
      results.push({ type: action.type, rowId: action.rowId, error: message(error, "Publishing refused it.") });
    }
  }
  return results;
}

async function takeLease(workspaceId, { force, queue }) {
  const startedAt = clock();
  return storeFor(workspaceId).mutate((document) => {
    if (!document.google || !document.sheet) return false;
    if (document.lease && Date.parse(document.lease) > startedAt) {
      // The sheet changed during a check: that check runs once more when it ends.
      if (queue) document.again = true;
      return false;
    }
    if (!force && document.lastAttemptAt && Date.parse(document.lastAttemptAt) > startedAt - AUTO_CHECK_MS) return false;
    document.lease = iso(startedAt + LEASE_MS);
    document.lastAttemptAt = iso(startedAt);
    document.again = false;
    return true;
  });
}

/**
 * Checks the workspace's sheet now. `force` skips the every-few-minutes limit
 * (the Sheet page and Check now); a check already running is never doubled.
 * Returns the overview, with `ran` saying whether this call checked.
 */
export async function checkSheet(workspaceId, { force = false, queue = false } = {}) {
  for (let round = 0; round < 3; round += 1) {
    const ran = await checkOnce(workspaceId, { force, queue });
    if (!ran) return { ...(await sheetOverview(workspaceId)), ran: round > 0 };
    const document = await storeFor(workspaceId).read();
    // Another change came in during the check, or big media is still copying from a change: go again.
    if (!document.again && !(queue && round === 0 && document.lastCheck?.mediaWaiting)) break;
    force = true;
  }
  return { ...(await sheetOverview(workspaceId)), ran: true };
}

async function checkOnce(workspaceId, { force, queue }) {
  if (!(await takeLease(workspaceId, { force, queue }))) return false;
  const startedAt = clock();
  const store = storeFor(workspaceId);
  let lastCheck;
  try {
    lastCheck = await runCheck(workspaceId, startedAt);
  } catch (error) {
    const status = Number(error?.status) || 500;
    if (status >= 500 && status !== 503) console.error("Sheet check failed", { workspaceId, message: message(error, "") });
    lastCheck = { at: iso(startedAt), ok: false, error: message(error, "The sheet couldn't be checked."), durationMs: clock() - startedAt };
  }
  await store.mutate((document) => {
    if (lastCheck.ok || !document.lastCheck?.ok) document.lastCheck = lastCheck;
    else document.lastCheck = { ...document.lastCheck, at: lastCheck.at, ok: false, error: lastCheck.error };
    document.lease = null;
  });
  return true;
}

function watchActive(document) {
  return Boolean(document.watch?.channelId && Date.parse(document.watch.expiresAt) > clock());
}

/**
 * Posts were just saved from Create: for a while the sheet is checked every
 * minute (not every five while Drive reports changes), so when someone picks a
 * saved post in Media, its text fills in within a minute or so.
 */
export async function expectSheetEdits(workspaceId, minutes = 30) {
  const store = storeFor(workspaceId);
  const document = await store.read();
  if (!document.google || !document.sheet) return false;
  await store.mutate((current) => { current.busyUntil = iso(clock() + minutes * 60_000); });
  return true;
}

/**
 * For the desktop helper's call every minute; never throws. Checks when one
 * of the sheet's posts was posted, failed or started posting (so its status
 * shows at once), while media is still copying, or when the last check is
 * older than a minute (five while Drive reports each change).
 */
export async function checkSheetIfDue(workspaceId) {
  try {
    const document = await storeFor(workspaceId).read();
    if (!document.google || !document.sheet || document.google.problem) return;
    // Just after posts were saved from Create, every minute: a picked post's text fills in quickly.
    const every = watchActive(document) && !(Date.parse(document.busyUntil || "") > clock()) ? WATCHED_CHECK_MS : AUTO_CHECK_MS;
    let due = !document.lastAttemptAt || Date.parse(document.lastAttemptAt) <= clock() - every || document.lastCheck?.mediaWaiting > 0;
    if (!due) {
      const { uploads } = await publishing.snapshot(workspaceId);
      const statuses = new Map(uploads.map((upload) => [upload.id, upload.status]));
      due = Object.values(document.rows).some((record) => record.uploadId && !record.posted && (statuses.get(record.uploadId) || "gone") !== (record.seen || "queued"));
    }
    if (due) await checkSheet(workspaceId, { force: true });
    await syncCompanyDriveSharingIfDue(workspaceId);
  } catch (error) {
    console.warn("Automatic sheet check failed", message(error, ""));
  }
}

// ---------------------------------------------------------------------------
// Google Drive's notice that the sheet changed

function hookKey() {
  return createHash("sha256").update(`publishing-sheet-hook:${String(process.env.CREDENTIAL_ENCRYPTION_KEY || "")}`).digest();
}

function hookSignature(workspaceId, channelId) {
  return createHmac("sha256", hookKey()).update(`${workspaceId}\n${channelId}`).digest("base64url");
}

/** Where Google sends its notices, or "" when this server isn't public (a local copy). */
function hookAddress() {
  try {
    const origin = publicSiteOrigin("http://localhost/");
    return new URL(origin).hostname === "localhost" ? "" : `${origin}/api/publishing-sheet/hook`;
  } catch {
    return "";
  }
}

/** Starts (or renews) Drive's watch on the sheet. Failing is fine: the regular checks still run. */
async function ensureWatch(workspaceId, token, document) {
  const address = hookAddress();
  if (!address) return;
  const watch = document.watch;
  if (watch?.channelId && Date.parse(watch.expiresAt) - clock() > WATCH_RENEW_MS) return;
  if (watch?.failedAt && clock() - Date.parse(watch.failedAt) < WATCH_RETRY_MS) return;
  const channelId = randomUUID();
  try {
    const started = await google.watchFile(token, document.sheet.spreadsheetId, {
      id: channelId,
      address,
      token: `${workspaceId}.${hookSignature(workspaceId, channelId)}`,
      expiration: clock() + WATCH_MS,
    });
    await storeFor(workspaceId).mutate((current) => {
      current.watch = { channelId, resourceId: started.resourceId, expiresAt: iso(Number(started.expiration) || clock() + WATCH_MS), startedAt: iso(clock()) };
    });
    if (watch?.channelId && watch.resourceId) await google.stopWatch(token, watch).catch(() => undefined);
  } catch (error) {
    await storeFor(workspaceId).mutate((current) => {
      current.watch = { ...(current.watch?.channelId && Date.parse(current.watch.expiresAt) > clock() ? current.watch : {}), failedAt: iso(clock()), error: message(error, "") };
    });
  }
}

/**
 * Google Drive's notice that the sheet changed (headers X-Goog-Channel-ID,
 * -Token and -Resource-State). Returns the workspace to check, or "" for a
 * notice that isn't ours or needs nothing.
 */
export async function sheetHookWorkspace({ channelId, token, state }) {
  const text = String(token || "");
  const dot = text.lastIndexOf(".");
  if (dot < 1 || !channelId) return "";
  const workspaceId = text.slice(0, dot);
  const expected = Buffer.from(hookSignature(workspaceId, String(channelId)));
  const given = Buffer.from(text.slice(dot + 1));
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return "";
  const document = await storeFor(workspaceId).read();
  if (!document.sheet || document.watch?.channelId !== String(channelId)) return "";
  // "sync" only says the watch started.
  return state === "sync" ? "" : workspaceId;
}

async function runCheck(workspaceId, startedAt) {
  const store = storeFor(workspaceId);
  const token = await accessToken(workspaceId);
  const document = await store.read();
  const principal = sheetPrincipal(workspaceId, document);
  const { spreadsheetId, postsSheetId, mediaFolderId } = document.sheet;
  const read = await google.readPostingSheet(token, spreadsheetId, postsSheetId);
  const snapshot = await publishing.snapshot(workspaceId);

  // An older sheet gets the current dropdowns, hints and row colours.
  const lookProblems = [];
  if ((document.sheet.lookVersion || 1) < sheetsApi.SHEET_LOOK_VERSION) {
    await google.refreshSheetLook(token, spreadsheetId)
      .then(() => store.mutate((current) => { if (current.sheet) current.sheet.lookVersion = sheetsApi.SHEET_LOOK_VERSION; }))
      .catch((error) => {
        console.warn("The sheet's look couldn't be refreshed", message(error, ""));
        lookProblems.push(`The sheet's dropdowns and colours couldn't be updated: ${message(error, "Google refused it")}`);
      });
  }

  // New or renamed accounts, or new files in the Media folder (and its
  // folders, like Create's "<Business> posts") or in someone's own folder
  // (Team → their name, and the folders in it): refresh the dropdowns.
  const folderFiles = await mediaFolderFiles(token, mediaFolderId);
  for (const folder of Object.values(document.memberFolders)) {
    if (!folder?.id || folder.rootId !== document.sheet.folderId) continue;
    try {
      folderFiles.push(...await google.listFolderTree(token, folder.id));
    } catch (error) {
      console.warn("A member's Drive folder couldn't be read", message(error, ""));
    }
  }
  const mediaNames = mediaNamesOf(folderFiles);
  const labels = accountLabels(snapshot.accounts);
  const people = await teamPeople(workspaceId);
  const accountsKey = accountsKeyOf(labels, mediaNames, peopleNames(people));
  if (accountsKey !== document.accountsKey) {
    const apps = SHEET_APPS.filter((app) => snapshot.accounts.some((account) => account.platform === app));
    await google.writeLists(token, spreadsheetId, { accountLabels: [...labels.values()], apps: apps.length ? apps : SHEET_APPS, mediaNames, people: peopleNames(people) })
      .then(() => store.mutate((current) => { current.accountsKey = accountsKey; }))
      .catch((error) => {
        console.warn("Sheet dropdowns couldn't be refreshed", message(error, ""));
        lookProblems.push(`The dropdown lists couldn't be updated: ${message(error, "Google refused it")}`);
      });
  }

  let parsed = readSheetRows(read.values, { accounts: snapshot.accounts, timeZone: read.timeZone, now: clock() });
  if (parsed.problem) return { at: iso(startedAt), ok: false, error: parsed.problem, durationMs: clock() - startedAt };

  // A picture or video saved from Create, with an empty Post text: the text
  // for the row's app fills in by itself (never over words someone typed).
  const filledCells = await fillSavedText(workspaceId, token, parsed, folderFiles).catch((error) => {
    console.warn("Saved post text couldn't be filled in", message(error, ""));
    return [];
  });
  if (filledCells.length) {
    await google.writeCells(token, spreadsheetId, read.postsTitle, filledCells, { raw: true });
    read.values = applyCells(read.values, filledCells);
    parsed = readSheetRows(read.values, { accounts: snapshot.accounts, timeZone: read.timeZone, now: clock() });
  }

  // The Post text shows itself the moment Media and App are picked (a formula in the sheet).
  await instantText(workspaceId, token, document, read, parsed, filledCells).catch((error) => {
    console.warn("Instant post text couldn't be set up", message(error, ""));
  });

  // Media: match names to Drive files, then copy new ones (big videos carry on next check).
  const uploadsBefore = new Map(snapshot.uploads.map((upload) => [upload.id, upload]));
  const isLocked = (row) => {
    const record = document.rows[row.rowId];
    return Boolean(record?.posted) || ["processing", "posted"].includes(uploadsBefore.get(record?.uploadId)?.status);
  };
  const toCopy = await matchMedia(token, document, parsed.rows, isLocked, folderFiles);
  const deadline = startedAt + MEDIA_BUDGET_MS;
  for (const file of toCopy) {
    if (clock() >= deadline) break;
    try {
      await copyMedia(workspaceId, principal, token, file, deadline);
    } catch (error) {
      const reason = message(error, "Drive didn't send it.");
      await store.mutate((current) => {
        current.media[file.id] = { ...(current.media[file.id] || {}), version: file.version, name: file.name, error: reason, stageId: null };
      });
    }
  }
  if (toCopy.length) {
    const fresh = await store.read();
    for (const row of parsed.rows) {
      const entry = row.media?.fileId ? fresh.media[row.media.fileId] : null;
      if (!entry || entry.version !== row.media.version) continue;
      if (entry.record) row.media = { fileId: row.media.fileId, version: entry.version, record: entry.record };
      else if (entry.error) row.media = { problem: `"${entry.name}" couldn't be copied from Drive: ${entry.error}` };
      else row.media.percent = entry.size ? (entry.offset / entry.size) * 100 : 0;
    }
  }

  // Schedule, change or cancel posts.
  const current = await store.read();
  const plan = planSheet(parsed.rows, { state: current, uploadsById: uploadsBefore, now: clock(), spreadsheetId });
  const results = plan.actions.length ? await runActions(principal, plan.actions, people) : [];
  const applied = applySheetResults(current, results, { goneRowIds: plan.goneRowIds });
  const after = plan.actions.length ? await publishing.snapshot(workspaceId) : snapshot;
  const uploadsById = new Map(after.uploads.map((upload) => [upload.id, upload]));
  for (const record of Object.values(applied.rows)) {
    const upload = uploadsById.get(record.uploadId);
    // What the post was when its row was last written, so a new status gets written at once.
    if (record.uploadId) record.seen = upload?.status || "gone";
    if (upload?.status === "posted" && !record.posted) record.posted = { at: upload.postedAt || upload.updatedAt || iso(clock()), link: upload.postUrl || "" };
    else if (record.posted && upload?.postUrl && !record.posted.link) record.posted.link = upload.postUrl;
  }

  // Each row's Status, Post link and Row ID.
  const columns = parsed.columns;
  const cells = [];
  const statuses = [];
  const problems = [];
  for (const row of parsed.rows) {
    const record = applied.rows[row.rowId];
    const shown = row.rowId
      ? rowStatus(row, { record, upload: uploadsById.get(record?.uploadId), note: plan.notes.get(row.rowId), error: applied.errors.get(row.rowId), timeZone: read.timeZone })
      : { status: "", link: "" };
    statuses.push(shown);
    if (shown.status.startsWith("Problem") || shown.status.startsWith("Failed") || shown.status.startsWith("Removed")) {
      if (problems.length < MAX_PROBLEMS) problems.push({ row: row.number, message: shown.status });
    }
    if (plan.guarded) continue;
    if (shown.status !== row.written.status) cells.push({ row: row.number, column: columns.status, value: shown.status });
    if (shown.link !== row.written.link) cells.push({ row: row.number, column: columns.link, value: shown.link });
    if (row.rowId !== row.written.rowId) cells.push({ row: row.number, column: columns.rowId, value: row.rowId });
  }
  let writeProblem = "";
  if (cells.length) {
    // Rows moved while checking (someone sorted or inserted rows): write next time instead of into the wrong row.
    const again = await google.readPostingSheet(token, spreadsheetId, postsSheetId);
    const filled = (cellsOfRow) => JSON.stringify((Array.isArray(cellsOfRow) ? cellsOfRow : [])
      .map((value, index) => (index === columns.status || index === columns.link ? "" : value ?? ""))
      .map((value) => String(value).trim()));
    const targets = new Set(cells.map((cell) => cell.row));
    const moved = [...targets].some((number) => filled(read.values[number - 1]) !== filled(again.values[number - 1]));
    if (moved) writeProblem = "The sheet changed while it was being checked; statuses update on the next check.";
    else await google.writeCells(token, spreadsheetId, read.postsTitle, cells);
  }

  // Kind sorts sheet posts on the Personas calendar (niche or personal on a persona's account).
  const kinds = {};
  for (const row of parsed.rows) {
    const uploadId = applied.rows[row.rowId]?.uploadId;
    if (uploadId && row.kind) kinds[uploadId] = row.kind;
  }
  if (Object.keys(kinds).length) await publishing.labelUploads(workspaceId, kinds).catch((error) => console.warn("Sheet kinds couldn't be saved", message(error, "")));

  // Remember the rows; forget copies of media no row uses any more.
  const used = new Set(parsed.rows.map((row) => row.media?.fileId).filter(Boolean));
  await store.mutate((latest) => {
    latest.rows = applied.rows;
    for (const [fileId, entry] of Object.entries(latest.media)) {
      if (!used.has(fileId) && !(entry.keepUntil && Date.parse(entry.keepUntil) > clock())) delete latest.media[fileId];
    }
  });
  await ensureWatch(workspaceId, token, await store.read());

  const counts = sheetCounts(statuses);
  return {
    at: iso(startedAt),
    ok: true,
    durationMs: clock() - startedAt,
    timeZone: read.timeZone,
    rows: parsed.rows.filter((row) => !row.empty).length,
    counts,
    problems,
    changes: { scheduled: results.filter((item) => item.type === "create" && !item.error).length, changed: results.filter((item) => item.type === "update" && !item.error).length, cancelled: results.filter((item) => item.type === "delete" && !item.error).length },
    mediaWaiting: parsed.rows.filter((row) => row.media && !row.media.record && !row.media.problem).length,
    warning: plan.guarded
      ? "The sheet looks empty, so no posts were cancelled. To cancel posts, untick Ready on their rows."
      : writeProblem || lookProblems[0] || (parsed.truncated ? `Only the first ${MAX_SHEET_ROWS} rows are read.` : ""),
  };
}

// ---------------------------------------------------------------------------
// Photos and videos uploaded on the Sheet page go to the Media folder in
// Drive and, at the same time, straight to private storage, so the sheet
// can post them without copying them from Drive.

function partsOf(stage, input) {
  const parts = (Array.isArray(input?.parts) ? input.parts : []).map((part) => ({
    index: Number(part?.index), offset: Number(part?.offset), byteSize: Number(part?.byteSize),
  }));
  if (parts.length < 1 || parts.length > 8) throw new SheetInputError("The upload batch is invalid.");
  for (const part of parts) {
    const expected = Math.min(stage.chunkSize, stage.size - part.offset);
    if (!Number.isInteger(part.offset) || part.offset < 0 || part.offset % stage.chunkSize !== 0 || part.index !== part.offset / stage.chunkSize || part.byteSize !== expected) {
      throw new SheetInputError("The upload parts don't match the upload.");
    }
  }
  return parts;
}

export async function startSheetUpload(principal, input = {}) {
  const size = Number(input.size);
  if (!Number.isInteger(size) || size < 1 || size > MAX_MEDIA_BYTES) throw new SheetInputError("The file is empty or larger than 2 GB.");
  const name = String(input.name || "").replace(/[\\/]/g, "").slice(0, 200);
  if (!mediaKindOf(name)) throw new SheetInputError("Choose a photo (JPG, PNG or WebP) or a video (MP4, MOV or WebM).");
  return publishing.createStage(principal, { originalName: name, mimeType: String(input.mimeType || ""), size });
}

export async function authorizeSheetUploadParts(principal, stagedUploadId, input) {
  const stage = await publishing.getStage(principal.workspaceId, String(stagedUploadId));
  const parts = partsOf(stage, input);
  return publishing.authorizeParts(parts.map((part) => ({ workspaceId: principal.workspaceId, fileName: stage.fileName, mimeType: stage.mimeType, ...part })));
}

export async function completeSheetUploadParts(principal, stagedUploadId, input) {
  const stage = await publishing.getStage(principal.workspaceId, String(stagedUploadId));
  const parts = partsOf(stage, input).filter((part) => part.offset >= stage.offset);
  if (!parts.length) return { offset: stage.offset };
  if (parts[0].offset !== stage.offset) throw new SheetInputError("The upload parts arrived out of order.");
  const verified = await publishing.verifyParts(parts.map((part) => ({ workspaceId: principal.workspaceId, fileName: stage.fileName, ...part })));
  return publishing.advanceParts(principal, stage.id, verified);
}

/** Both copies are in: remember the stored one as that Drive file's, so no copy is needed. */
export async function finishSheetUpload(principal, stagedUploadId, { driveFileId } = {}) {
  const document = await storeFor(principal.workspaceId).read();
  if (!document.sheet) throw new SheetInputError("Make the posting sheet first.", 409);
  const token = await accessToken(principal.workspaceId);
  const file = await google.getDriveFile(token, String(driveFileId || ""));
  if (!file?.id || !file.parents?.includes(document.sheet.mediaFolderId)) throw new SheetInputError("That file isn't in the sheet's Media folder.");
  const stage = await publishing.getStage(principal.workspaceId, String(stagedUploadId));
  if (stage.size !== file.size) throw new SheetInputError("The two copies of the file don't match. It will be copied from Drive instead.");
  const record = mediaRecord(await publishing.finishStaged(principal, stage.id));
  await storeFor(principal.workspaceId).mutate((current) => {
    current.media[file.id] = {
      version: file.version, name: file.name, size: file.size, stageId: null, offset: file.size,
      record, doneAt: iso(clock()), keepUntil: iso(clock() + MEDIA_KEEP_MS),
    };
  });
  return { fileId: file.id, name: file.name };
}

// ---------------------------------------------------------------------------
// The company's AgenticThat folder in Google Drive, for other features
// (persona photos): made with the posting sheet.

/** Whether files can be saved to the company's Drive folder, and why not. */
export async function companyDriveStatus(workspaceId) {
  const document = await storeFor(workspaceId).read();
  if (!document.google) return { ready: false, reason: "Connect Google on Publishing → Google Sheet first. The photos are saved in that Google Drive." };
  if (!document.sheet?.folderId) return { ready: false, reason: "Make the posting sheet on Publishing → Google Sheet first. The photos go in its AgenticThat folder in Google Drive." };
  return { ready: true, reason: "", folderUrl: document.sheet.folderUrl || "" };
}

/**
 * Saves files into folders under the company's AgenticThat folder,
 * e.g. ["Personas", "Riya Sharma"]. Returns the last folder and the files.
 */
export async function saveToCompanyDrive(workspaceId, folderNames, files, { member = null, base = "company", versions = false } = {}) {
  const { token, folderId, folderUrl } = await companyDriveFolder(workspaceId, folderNames, { member, base });
  const saved = [];
  for (const file of files) {
    const uploaded = await google.uploadFile(token, { ...file, parentId: folderId });
    // Its version (modified time), so a later edit in Drive can be told apart.
    if (versions) uploaded.version = (await google.getDriveFile(token, uploaded.id).catch(() => null))?.version || "";
    saved.push(uploaded);
  }
  return { folderId, folderUrl, files: saved };
}

/**
 * A folder under the company's AgenticThat folder (base "company"), its Media
 * folder (base "media": what's saved there shows in the sheet's Media
 * dropdown), or a member's own folder; made when missing. With a short-lived
 * token, for uploads straight from the browser.
 */
export async function companyDriveFolder(workspaceId, folderNames, { member = null, base = "company" } = {}) {
  const status = await companyDriveStatus(workspaceId);
  if (!status.ready) throw new SheetInputError(status.reason, 409);
  const document = await storeFor(workspaceId).read();
  const token = await accessToken(workspaceId);
  let folder;
  if (member?.userId) folder = await memberFolder(workspaceId, token, member);
  else if (base === "media" && document.sheet.mediaFolderId) folder = { id: document.sheet.mediaFolderId, url: document.sheet.mediaFolderUrl || "" };
  else folder = { id: document.sheet.folderId, url: document.sheet.folderUrl || "" };
  for (const name of folderNames) folder = await google.ensureFolder(token, name, folder.id);
  return { token, folderId: folder.id, folderUrl: folder.url || `https://drive.google.com/drive/folders/${folder.id}` };
}

/** What Drive says about a file AgenticThat may open (name, folder, size, version). */
export async function companyDriveFileInfo(workspaceId, fileId) {
  return google.getDriveFile(await accessToken(workspaceId), String(fileId || ""));
}

/** A file AgenticThat saved in the company's Drive. */
export async function companyDriveFile(workspaceId, fileId) {
  return google.downloadFile(await accessToken(workspaceId), fileId);
}

// ---------------------------------------------------------------------------
// The team in the company's AgenticThat folder. Each member says once which
// Google account they use for Drive (any Google login; their work email if
// they say nothing), and the folder (the sheet, the media, the persona
// photos) is shared with that account only, as Editor. Nobody else gets in:
// it doesn't open by link. Leaving the company, losing the Publishing role or
// changing the Google account takes the access away again. Each member also
// gets a folder with their name (in "Team"), and what they save goes there.

/** Addresses without a Google account are tried again this often. */
const SHARE_RETRY_MS = 6 * 60 * 60_000;
/** The full check runs at least this often (joins and removals run it at once). */
const SHARING_EVERY_MS = 60 * 60_000;
const SHARE_MESSAGE = "Your company's AgenticThat folder: the posting sheet, the media and the persona photos.";
const TEAM_FOLDER = "Team";
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function sharingSummary(document) {
  const entries = Object.entries(document.sharing || {});
  return {
    shared: entries.filter(([, entry]) => entry.state === "shared").map(([email]) => email).sort(),
    needsGoogle: entries.filter(([, entry]) => entry.state === "no_google").map(([email]) => email).sort(),
    problem: document.sharingProblem || "",
  };
}

/** The Google account a member opens Drive with: the one they gave, or their login email. */
function driveEmailOf(document, member) {
  return String(document.driveEmails?.[member.userId] || member.email || "").trim().toLowerCase();
}

/** Where a member's access stands: shared, no_google (not a Google account), owner, or waiting. */
function accessOf(document, email) {
  if (email && email === String(document.google?.email || "").toLowerCase()) return "owner";
  return document.sharing?.[email]?.state || "waiting";
}

function folderNameOf(member) {
  const name = String(member.name || "").replace(/[\\/]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  return name || String(member.email || "Member").split("@")[0];
}

/** The member's own folder, made the first time. */
async function memberFolder(workspaceId, token, member) {
  const store = storeFor(workspaceId);
  const document = await store.read();
  if (!document.sheet?.folderId) throw new SheetInputError("Make the posting sheet first.", 409);
  const known = document.memberFolders[member.userId];
  if (known?.id && known.rootId === document.sheet.folderId) return { id: known.id, url: known.url };
  // Two members with the same name: the second gets their email in the name too.
  let name = folderNameOf(member);
  const taken = Object.entries(document.memberFolders).some(([userId, entry]) => userId !== member.userId && entry.name?.toLowerCase() === name.toLowerCase());
  if (taken && member.email) name = `${name} (${member.email})`;
  const teamFolder = await google.ensureFolder(token, TEAM_FOLDER, document.sheet.folderId);
  const folder = await google.ensureFolder(token, name, teamFolder.id);
  await store.mutate((current) => {
    if (current.sheet?.folderId !== document.sheet.folderId) return;
    current.memberFolders[member.userId] = { name, id: folder.id, url: folder.url, rootId: document.sheet.folderId, at: iso(clock()) };
  });
  return folder;
}

/**
 * Shares the folder with each member's Google account, takes it away from
 * accounts that shouldn't have it, closes link access, and makes each
 * member's folder. Never throws.
 */
export async function syncCompanyDriveSharing(workspaceId) {
  try {
    const store = storeFor(workspaceId);
    const document = await store.read();
    if (!document.google || document.google.problem || !document.sheet?.folderId) return null;
    const folderId = document.sheet.folderId;
    const token = await accessToken(workspaceId);
    let failed = "";

    // 1. Only the members' own Google accounts get in: no access by link.
    let linkClosed = document.linkClosed;
    if (!linkClosed) {
      try {
        await google.closeLinkAccess(token, folderId);
        await google.closeLinkAccess(token, document.sheet.spreadsheetId);
        linkClosed = true;
      } catch (error) {
        failed = message(error, "Closing access by link failed.");
      }
    }

    // The sheet, Media and Team belong inside the company folder (where the
    // members are let in). Anything Google left in My Drive is moved there.
    if (!failed) {
      try {
        await google.placeInFolder(token, document.sheet.spreadsheetId, folderId);
        if (document.sheet.mediaFolderId) await google.placeInFolder(token, document.sheet.mediaFolderId, folderId);
        const teamFolder = Object.values(document.memberFolders).length ? await google.ensureFolder(token, TEAM_FOLDER, folderId) : null;
        if (teamFolder?.id) {
          await google.placeInFolder(token, teamFolder.id, folderId);
          for (const entry of Object.values(document.memberFolders)) {
            if (entry?.id && entry.rootId === folderId) await google.placeInFolder(token, entry.id, teamFolder.id);
          }
        }
      } catch (error) {
        failed = message(error, "Moving the sheet and Media into the company folder failed.");
      }
    }

    // 2. A folder with each member's name.
    const members = (await team.members(workspaceId))
      .map((member) => ({ ...member, email: String(member.email || "").trim().toLowerCase() }))
      .filter((member) => member.userId && member.email);
    for (const member of members) {
      if (failed) break;
      try { await memberFolder(workspaceId, token, member); } catch (error) { failed = message(error, "Making a member's folder failed."); }
    }

    // 3. Each member's Google account, as Editor, on what's theirs: the
    // sheet, Media and their own folder. Workspace Owners get the whole
    // company folder (everyone's). Anything else they had is taken away.
    const owner = String(document.google.email || "").toLowerCase();
    const fresh = await store.read();
    const desired = new Map();
    for (const member of members) {
      const email = driveEmailOf(document, member);
      if (!email || email === owner) continue;
      const own = fresh.memberFolders[member.userId];
      const files = member.manager
        ? [folderId]
        : [document.sheet.spreadsheetId, document.sheet.mediaFolderId, own?.rootId === folderId ? own.id : ""];
      if (!desired.has(email)) desired.set(email, new Set());
      for (const fileId of files.filter(Boolean)) desired.get(email).add(fileId);
    }
    // A Workspace Owner's whole-folder access covers the rest.
    for (const files of desired.values()) if (files.has(folderId)) for (const fileId of [...files]) if (fileId !== folderId) files.delete(fileId);

    const sharing = {};
    for (const [email, entry] of Object.entries(document.sharing)) {
      // Older entries held one permission, on the company folder.
      const grants = entry.grants || (entry.permissionId ? { [folderId]: entry.permissionId } : {});
      sharing[email] = { state: entry.state, at: entry.at, grants: { ...grants } };
    }
    for (const [email, files] of desired) {
      if (failed) break;
      const entry = sharing[email] || { state: "waiting", at: iso(clock()), grants: {} };
      sharing[email] = entry;
      if (entry.state === "no_google" && Date.parse(entry.at) > clock() - SHARE_RETRY_MS) continue;
      try {
        for (const fileId of files) {
          if (entry.grants[fileId]) continue;
          // Google emails them once, with the first file shared.
          const notify = Object.keys(entry.grants).length === 0;
          entry.grants[fileId] = await google.shareFile(token, fileId, email, { message: SHARE_MESSAGE, notify });
        }
        for (const [fileId, permissionId] of Object.entries(entry.grants)) {
          if (files.has(fileId)) continue;
          await google.unshareFile(token, fileId, permissionId);
          delete entry.grants[fileId];
        }
        Object.assign(entry, { state: "shared", at: iso(clock()) });
      } catch (error) {
        if (error?.code === "no_google") Object.assign(entry, { state: "no_google", at: iso(clock()) });
        else failed = message(error, "Sharing failed.");
      }
    }
    if (!failed) {
      for (const [email, entry] of Object.entries(sharing)) {
        if (desired.has(email)) continue;
        try {
          for (const [fileId, permissionId] of Object.entries(entry.grants)) await google.unshareFile(token, fileId, permissionId);
          delete sharing[email];
        } catch (error) {
          failed = message(error, "Taking access away failed.");
          break;
        }
      }
    }
    if (failed) console.warn("Sharing the company's Drive folder failed", failed);
    await store.mutate((current) => {
      if (current.sheet?.folderId !== folderId) return;
      current.sharing = sharing;
      current.linkClosed = linkClosed;
      current.sharingAt = failed ? current.sharingAt : iso(clock());
      current.sharingProblem = failed;
    });
    return sharingSummary({ sharing, sharingProblem: failed });
  } catch (error) {
    const problem = message(error, "Sharing failed.");
    console.warn("Sharing the company's Drive folder failed", problem);
    // Shown on the Sheet page, so the reason is known.
    try { await storeFor(workspaceId).mutate((current) => { current.sharingProblem = problem; }); } catch { /* shown next time */ }
    return null;
  }
}

/** The regular check, at most hourly. */
export async function syncCompanyDriveSharingIfDue(workspaceId) {
  const document = await storeFor(workspaceId).read();
  if (document.sharingAt && Date.parse(document.sharingAt) > clock() - SHARING_EVERY_MS) return;
  await syncCompanyDriveSharing(workspaceId);
}

/**
 * What a member sees: their own folder, the company's, the Google account
 * they open them with and whether it's in yet. Null without a sheet.
 */
export async function myDriveFolders(principal) {
  try {
    const document = await storeFor(principal.workspaceId).read();
    if (!document.google || document.google.problem || !document.sheet?.folderId) return null;
    const token = await accessToken(principal.workspaceId);
    const mine = await memberFolder(principal.workspaceId, token, { userId: principal.userId, name: principal.name, email: principal.email });
    const email = driveEmailOf(document, { userId: principal.userId, email: principal.email });
    // The whole company folder (everyone's folders) is for Workspace Owners and whoever connected Google.
    const members = await team.members(principal.workspaceId).catch(() => []);
    const whole = email === String(document.google.email || "").toLowerCase() || members.some((member) => member.userId === principal.userId && member.manager);
    return { mine: mine.url, company: whole ? document.sheet.folderUrl || "" : "", media: document.sheet.mediaFolderUrl || "", email, chosen: Boolean(document.driveEmails[principal.userId]), access: accessOf(document, email) };
  } catch (error) {
    console.warn("The member's Drive folder couldn't be opened", message(error, ""));
    return null;
  }
}

/**
 * Sets the Google account a member opens Drive with (their own, or anyone's
 * for someone who manages the team), then shares the folder with it at once
 * and takes it away from the old one.
 */
export async function setDriveEmail(workspaceId, userId, email) {
  const value = String(email || "").trim().toLowerCase();
  if (!EMAIL.test(value) || value.length > 254) throw new SheetInputError("Enter the Google account's email, like name@gmail.com.");
  const store = storeFor(workspaceId);
  const document = await store.read();
  if (!document.sheet) throw new SheetInputError("Make the posting sheet first.", 409);
  const members = await team.members(workspaceId);
  if (!members.some((member) => member.userId === userId)) throw new SheetInputError("Only people in the company with Publishing access can open the folder.", 403);
  await store.mutate((current) => {
    current.driveEmails[userId] = value;
    // A new try for this address, even if it had no Google account before.
    if (current.sharing[value]?.state === "no_google") delete current.sharing[value];
  });
  await syncCompanyDriveSharing(workspaceId);
}

/** For the team's managers: each member, the Google account they use and whether it's in. */
export async function driveTeam(workspaceId) {
  const document = await storeFor(workspaceId).read();
  if (!document.sheet) return [];
  const members = await team.members(workspaceId);
  return members.map((member) => {
    const email = driveEmailOf(document, { ...member, email: String(member.email || "").toLowerCase() });
    return { userId: member.userId, name: member.name || member.email, login: String(member.email || "").toLowerCase(), email, chosen: Boolean(document.driveEmails[member.userId]), access: accessOf(document, email) };
  }).sort((a, b) => a.name.localeCompare(b.name));
}
