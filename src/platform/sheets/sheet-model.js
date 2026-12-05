// Posting from a Google Sheet: the rules, with no Google or storage calls.
//
// A company fills a sheet (one row a post: date, time, app, account, text,
// media, ready). Each check reads the rows, schedules every Ready row as a
// Publishing post on that account at that time, and writes each row's status
// and post link back. These functions decide what to schedule, change or
// cancel, and what each row's status says; publishing-sheet-store.js runs them.

import { createHash, randomBytes } from "node:crypto";
import {
  APP_LABELS,
  APP_TEXT_LIMITS,
  displayDate,
  displayTime,
  mediaKindOf,
  parseApp,
  parseSheetDate,
  parseSheetTime,
  PERSONA_APPS,
  utcToZoned,
  zonedToUtcIso,
} from "../../../services/publishing/queue-runner/shared/personas.js";

export class SheetInputError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

/** The posting sheet's columns, in order, and other names people give them. */
export const SHEET_COLUMNS = [
  { key: "date", header: "Date", width: 110, aliases: ["date", "day", "post date", "publish date", "posting date"] },
  { key: "time", header: "Time", width: 80, aliases: ["time", "post time", "publish time", "posting time"] },
  { key: "app", header: "App", width: 110, aliases: ["app", "platform", "network", "channel", "social", "social media"] },
  { key: "account", header: "Account", width: 200, aliases: ["account", "page", "profile", "handle", "post as", "account name"] },
  { key: "who", header: "Who", width: 140, aliases: ["who", "by", "posted by", "author", "owner", "person", "team member", "made by"] },
  { key: "text", header: "Post text", width: 380, aliases: ["post text", "text", "caption", "content", "post", "message", "copy", "description"] },
  { key: "media", header: "Media", width: 170, aliases: ["media", "photo", "image", "video", "picture", "file", "media file", "photo/video"] },
  { key: "title", header: "Title", width: 170, aliases: ["title", "video title", "headline"] },
  { key: "kind", header: "Kind", width: 100, aliases: ["kind", "type", "pillar", "category", "post type"] },
  { key: "ready", header: "Ready", width: 70, aliases: ["ready", "approved", "go", "schedule"] },
  { key: "status", header: "Status", width: 300, aliases: ["status"] },
  { key: "link", header: "Post link", width: 220, aliases: ["post link", "link", "url", "post url"] },
  { key: "rowId", header: "Row ID", width: 90, aliases: ["row id"] },
];
export const SHEET_HEADERS = SHEET_COLUMNS.map((column) => column.header);
/** The columns AgenticThat writes; the person fills the rest. */
export const WRITTEN_COLUMNS = ["status", "link", "rowId"];
export const KINDS = ["Brand", "Niche", "Personal"];
export const SHEET_APPS = PERSONA_APPS;
export const MAX_SHEET_ROWS = 2000;
export const MEDIA_FOLDER_NAME = "Media";
/** Statuses start with these words, so a person can filter the Status column. */
export const STATUS_WORDS = ["Draft", "Scheduled", "Posting", "Posted", "Failed", "Problem", "Waiting", "Removed", "Getting"];

const normal = (value) => String(value ?? "").trim().toLowerCase().replace(/[\s_]+/g, " ").replace(/[:*]$/, "");

/** 0 → A, 26 → AA. */
export function columnLetter(index) {
  let value = index + 1;
  let letters = "";
  while (value > 0) {
    const remainder = (value - 1) % 26;
    letters = String.fromCharCode(65 + remainder) + letters;
    value = Math.floor((value - 1) / 26);
  }
  return letters;
}

/** Which column holds each field, from the header row. */
export function mapHeader(header = []) {
  const names = header.map(normal);
  const found = {};
  for (const column of SHEET_COLUMNS) {
    for (const alias of [normal(column.header), ...column.aliases]) {
      const index = names.findIndex((name, position) => name === alias && !Object.values(found).includes(position));
      if (index >= 0) {
        found[column.key] = index;
        break;
      }
    }
  }
  return found;
}

/** Why the header can't be used, or "". */
export function headerProblem(columns) {
  const missing = ["date", "time", "account", "text", "ready", "status", "link", "rowId"]
    .filter((key) => columns[key] === undefined)
    .map((key) => `"${SHEET_COLUMNS.find((column) => column.key === key).header}"`);
  return missing.length ? `The sheet's first row is missing the ${missing.join(", ")} column${missing.length > 1 ? "s" : ""}. Put the headings back as they were.` : "";
}

// ---------------------------------------------------------------------------
// Accounts: each workspace account gets one label for the Account dropdown.

/** "Saffron Table (Instagram)": unique within the workspace. */
export function accountLabels(accounts = []) {
  const usable = accounts.filter((account) => SHEET_APPS.includes(account.platform));
  const labels = new Map();
  const taken = new Set();
  for (const account of usable) {
    const name = String(account.displayName || account.handle || APP_LABELS[account.platform] || "Account").replace(/\s+/g, " ").trim().slice(0, 80);
    let label = `${name} (${APP_LABELS[account.platform]})`;
    if (taken.has(label.toLowerCase()) && account.handle) label = `${name} @${String(account.handle).replace(/^@/, "")} (${APP_LABELS[account.platform]})`;
    for (let copy = 2; taken.has(label.toLowerCase()); copy += 1) label = `${name} ${copy} (${APP_LABELS[account.platform]})`;
    taken.add(label.toLowerCase());
    labels.set(account.id, label);
  }
  return labels;
}

/**
 * The account a row means: its dropdown label, its name or its @handle, on
 * the row's app. With no app, a name used by one account only is enough.
 */
export function matchAccount(value, app, accounts, labels) {
  const wanted = normal(value).replace(/^@/, "");
  if (!wanted) return { problem: "Choose the Account to post from." };
  const candidates = accounts.filter((account) => labels.has(account.id) && (!app || account.platform === app));
  const exact = candidates.filter((account) => normal(labels.get(account.id)) === normal(value));
  const named = exact.length ? exact : candidates.filter((account) => [account.displayName, account.handle, String(account.handle || "").replace(/^@/, "")]
    .some((name) => name && normal(name).replace(/^@/, "") === wanted));
  if (named.length === 1) return { account: named[0] };
  if (named.length > 1) return { problem: `More than one ${app ? APP_LABELS[app] : ""} account is called "${String(value).trim()}". Pick it from the Account list.`.replace("  ", " ") };
  const elsewhere = app && accounts.some((account) => labels.has(account.id) && normal(labels.get(account.id)) === normal(value));
  if (elsewhere) return { problem: `"${String(value).trim()}" isn't ${["instagram", "x"].includes(app) ? "an" : "a"} ${APP_LABELS[app]} account. Check the App column.` };
  return { problem: `There's no account "${String(value).trim()}"${app ? ` on ${APP_LABELS[app]}` : ""} in this workspace. Pick one from the Account list.` };
}

// ---------------------------------------------------------------------------
// Reading rows

const TRUE_WORDS = new Set(["true", "yes", "y", "x", "✓", "✔", "☑", "ready", "1", "ok"]);
const cellText = (value) => (value === null || value === undefined ? "" : String(value)).replace(/\r\n/g, "\n").trim();
const asNumber = (value) => (typeof value === "string" && /^\d+(\.\d+)?$/.test(value.trim()) ? Number(value) : value);

export function isReady(value) {
  return value === true || TRUE_WORDS.has(normal(value));
}

export function parseKind(value) {
  const text = normal(value);
  if (!text) return "";
  if (["niche", "persona", "topic"].includes(text)) return "niche";
  if (["personal", "life", "lifestyle"].includes(text)) return "personal";
  if (["brand", "company", "business"].includes(text)) return "brand";
  return null;
}

/** A Drive file id from a Drive link, or "". */
export function driveFileId(value) {
  const text = String(value || "").trim();
  const match = /^https:\/\/(?:drive|docs)\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:export=\w+&)?id=)([A-Za-z0-9_-]{20,})/.exec(text);
  return match ? match[1] : "";
}

/**
 * A browser language ("en-IN") as a Google Sheets locale ("en_IN"), so dates
 * typed in the sheet are read the person's way (India: day/month). "" if unusable.
 */
export function sheetLocale(language) {
  const match = /^([a-z]{2,3})(?:[-_]([A-Za-z]{2}))?(?:[-_].*)?$/.exec(String(language || "").trim());
  if (!match) return "";
  return match[2] ? `${match[1]}_${match[2].toUpperCase()}` : match[1];
}

export function newRowId(random = randomBytes) {
  return `r${random(5).toString("hex")}`;
}

/**
 * The rows of the sheet (`values` is the grid with the header first), with
 * every Ready row checked. Row ids that are missing or copied get new ones.
 */
export function readSheetRows(values, { accounts = [], timeZone = "UTC", now = Date.now(), newId = newRowId } = {}) {
  const [header = [], ...body] = Array.isArray(values) ? values : [];
  const columns = mapHeader(header);
  const problem = headerProblem(columns);
  if (problem) return { columns, rows: [], problem };
  const labels = accountLabels(accounts);
  const usable = accounts.filter((account) => labels.has(account.id));
  const seenIds = new Set();
  const rows = [];
  body.slice(0, MAX_SHEET_ROWS).forEach((cells, index) => {
    const get = (key) => (columns[key] === undefined ? "" : (Array.isArray(cells) ? cells[columns[key]] : ""));
    const number = index + 2;
    const fields = {
      date: get("date"), time: get("time"), app: cellText(get("app")), account: cellText(get("account")),
      text: cellText(get("text")), media: cellText(get("media")), title: cellText(get("title")).replace(/\s+/g, " "),
      kind: cellText(get("kind")),
    };
    const written = { status: cellText(get("status")), link: cellText(get("link")), rowId: cellText(get("rowId")) };
    const empty = !cellText(fields.date) && !cellText(fields.time) && !fields.app && !fields.account && !fields.text && !fields.media && !fields.title;
    // An emptied row lets go of its id: a new post typed there later is a new row.
    let rowId = !empty && /^r[a-f0-9]{6,20}$/.test(written.rowId) ? written.rowId : "";
    if (rowId && seenIds.has(rowId)) rowId = "";
    if (!rowId && !empty) rowId = newId();
    if (rowId) seenIds.add(rowId);
    rows.push({ number, rowId, empty, ready: isReady(get("ready")), written, who: cellText(get("who")), ...checkRow(fields, { usable, labels, timeZone, now }) });
  });
  return { columns, rows, problem: "", truncated: body.length > MAX_SHEET_ROWS };
}

/** A row's post, or the first thing wrong with it. Media is matched to Drive files later. */
function checkRow(fields, { usable, labels, timeZone, now }) {
  const kind = parseKind(fields.kind);
  const out = { kind: kind || "", mediaName: fields.media, title: fields.title, text: fields.text };
  const fail = (problem) => ({ ...out, problem });
  const dateText = cellText(fields.date);
  const timeText = cellText(fields.time);
  let at = null;
  if (dateText || timeText) {
    const date = parseSheetDate(asNumber(fields.date));
    const time = parseSheetTime(asNumber(fields.time));
    if (!date) return fail(dateText ? `Write the date like 2026-12-25 ("${dateText}" isn't a date).` : "Add the date (or leave Date and Time empty to post now).");
    if (!time) return fail(timeText ? `Write the time like 09:30 or 6:30 PM ("${timeText}" isn't a time).` : "Add the time, like 09:30.");
    at = zonedToUtcIso(date, time, timeZone);
    out.date = date;
    out.time = time;
  }
  out.at = at;
  let app = "";
  if (fields.app) {
    app = parseApp(fields.app);
    if (!app || !SHEET_APPS.includes(app)) return fail(`"${fields.app}" isn't an app AgenticThat posts to. Pick one from the App list.`);
  }
  const match = matchAccount(fields.account, app, usable, labels);
  if (match.problem) return fail(match.problem);
  const account = match.account;
  app ||= account.platform;
  out.app = app;
  out.accountId = account.id;
  if (account.enabled === false) return fail(`The ${APP_LABELS[app]} account "${labels.get(account.id)}" is turned off in Accounts.`);
  if (kind === null) return fail(`Kind is Brand, Niche or Personal (not "${fields.kind}").`);
  if (!fields.text) return fail("Add the post text.");
  if (fields.text.length > APP_TEXT_LIMITS[app]) return fail(`${APP_LABELS[app]} posts can be ${APP_TEXT_LIMITS[app].toLocaleString("en-US")} characters; this one is ${fields.text.length.toLocaleString("en-US")}.`);
  const names = fields.media.split(/\n|,(?![^(]*\))/).map((name) => name.trim()).filter(Boolean);
  if (names.length > 1) return fail("Put one photo or video in Media (posts here take one file).");
  out.mediaName = names[0] || "";
  if (out.mediaName && !driveFileId(out.mediaName) && !mediaKindOf(out.mediaName)) {
    return fail(`"${out.mediaName}" isn't a photo or video file name. Use the file's full name, like menu.jpg.`);
  }
  if (!out.mediaName && ["instagram", "youtube"].includes(app)) return fail(`${APP_LABELS[app]} needs a photo or video in Media.`);
  if (app === "reddit" && !fields.title) return fail("Reddit posts need a Title.");
  if (fields.title.length > 300) return fail("The Title is longer than 300 characters.");
  return out;
}

// ---------------------------------------------------------------------------
// Planning a check

/** What a row's post is made from: when this changes, the post changes. */
export function rowFingerprint(row) {
  const media = row.media?.fileId ? `${row.media.fileId}@${row.media.version || ""}` : "";
  return createHash("sha256")
    .update(JSON.stringify([row.accountId, row.at || "now", row.text, row.title || "", media]))
    .digest("hex")
    .slice(0, 24);
}

/** The post a row becomes, as Publishing takes it. */
export function uploadInputFor(row, { spreadsheetId, attempt = 0 }) {
  const record = row.media?.record;
  const youtubeVideo = row.app === "youtube" && record?.kind === "video";
  const media = record
    ? {
      postFormat: record.kind === "video" ? "video" : "image",
      fileName: record.fileName,
      artifact: record.artifact || null,
      mimeType: record.mimeType,
      extension: record.extension || "",
      originalName: record.name,
      size: record.size,
      // The person put the file in their own Media folder to post it.
      rightsConfirmed: true,
    }
    : { postFormat: "text", originalName: "Text post" };
  return {
    accountId: row.accountId,
    caption: row.text,
    scheduledAt: row.at || null,
    ...media,
    ...(youtubeVideo ? { title: row.title || row.text.split("\n")[0].slice(0, 100), platformOptions: { youtube: { audience: "not_made_for_kids", visibility: "public" } } } : {}),
    ...(row.app === "reddit" ? { platformOptions: { reddit: { title: row.title } } } : {}),
    // The same row (and try) always makes the same post, so a repeated check never posts twice.
    sourceSubmissionId: `sheet:${spreadsheetId}:${row.rowId}${attempt ? `:${attempt}` : ""}`,
  };
}

const LOCKED = new Set(["processing", "posted"]);
const GRACE_MS = 60_000;

/**
 * What to do in Publishing for each row. `state.rows` remembers each row's
 * post and what it was made from. Returns the actions and a note per row that
 * explains anything that isn't simply scheduled.
 */
export function planSheet(rows, { state = {}, uploadsById = new Map(), now = Date.now(), spreadsheetId = "" } = {}) {
  const remembered = state.rows || {};
  const actions = [];
  const notes = new Map();
  const seen = new Set();
  const duplicates = new Map();
  for (const row of rows) {
    if (!row.rowId) continue;
    seen.add(row.rowId);
    const record = remembered[row.rowId] || {};
    const upload = record.uploadId ? uploadsById.get(record.uploadId) : null;
    // Posted rows never change (Publishing may have tidied the old post away since).
    if (record.posted) continue;
    const cancel = () => {
      if (upload && upload.status === "queued") actions.push({ type: "delete", rowId: row.rowId, uploadId: upload.id });
    };
    if (upload && LOCKED.has(upload.status)) continue;
    if (row.empty) {
      cancel();
      continue;
    }
    if (!row.ready) {
      cancel();
      notes.set(row.rowId, { kind: "draft" });
      continue;
    }
    if (row.problem) {
      cancel();
      notes.set(row.rowId, { kind: "problem", message: row.problem });
      continue;
    }
    if (row.media?.problem) {
      cancel();
      notes.set(row.rowId, { kind: "problem", message: row.media.problem });
      continue;
    }
    if (row.mediaName && !row.media?.record) {
      // Still being copied from Drive: whatever was scheduled stays until it's ready.
      notes.set(row.rowId, { kind: "media", percent: row.media?.percent || 0 });
      continue;
    }
    const key = [row.accountId, row.at || `now:${row.rowId}`, row.text, row.media?.fileId || ""].join("|");
    if (duplicates.has(key)) {
      cancel();
      notes.set(row.rowId, { kind: "problem", message: `This is the same post as row ${duplicates.get(key)}. Change it or untick Ready.` });
      continue;
    }
    duplicates.set(key, row.number);
    const fingerprint = rowFingerprint(row);
    const unchanged = record.fingerprint === fingerprint;
    if (upload?.status === "queued" && unchanged) continue;
    if (upload?.status === "failed" && unchanged) continue;
    if (!upload && record.uploadId && unchanged) {
      notes.set(row.rowId, { kind: "removed" });
      continue;
    }
    if (row.at && Date.parse(row.at) <= now + GRACE_MS) {
      // An unchanged waiting post whose time came stays as it is; a new or changed one needs a future time.
      cancel();
      const read = row.date && row.time ? `It reads as ${displayDate(row.date)}, ${displayTime(row.time)}, which` : "This date and time";
      notes.set(row.rowId, { kind: "problem", message: `${read} has passed. Write a later date and time, like 2026-12-25 and 14:30 (or empty both to post now).` });
      continue;
    }
    const sameTarget = upload?.status === "queued" && upload.accountId === row.accountId
      && (upload.fileName || "") === (row.media?.record?.fileName || "");
    if (sameTarget) {
      const input = uploadInputFor(row, { spreadsheetId, attempt: record.attempt || 0 });
      actions.push({
        type: "update",
        rowId: row.rowId,
        uploadId: upload.id,
        fingerprint,
        input: { caption: input.caption, scheduledAt: input.scheduledAt, title: input.title, platformOptions: input.platformOptions },
      });
      continue;
    }
    if (upload?.status === "queued") actions.push({ type: "delete", rowId: row.rowId, uploadId: upload.id });
    // A new try of a row that had a post before gets a new id, so Publishing doesn't hand back the old one.
    const attempt = record.uploadId ? (record.attempt || 0) + 1 : record.attempt || 0;
    actions.push({ type: "create", rowId: row.rowId, fingerprint, attempt, who: row.who || "", input: uploadInputFor(row, { spreadsheetId, attempt }) });
  }
  // Rows taken out of the sheet: their waiting posts are cancelled.
  const gone = Object.entries(remembered).filter(([rowId]) => !seen.has(rowId));
  const waitingGone = gone.filter(([, record]) => uploadsById.get(record.uploadId)?.status === "queued");
  const sheetLooksEmpty = rows.filter((row) => !row.empty).length === 0;
  const guarded = sheetLooksEmpty && waitingGone.length >= 3;
  if (!guarded) {
    for (const [rowId, record] of waitingGone) actions.push({ type: "delete", rowId, uploadId: record.uploadId, gone: true });
  }
  return { actions, notes, guarded, goneRowIds: guarded ? [] : gone.map(([rowId]) => rowId) };
}

/** The remembered rows after the actions ran (`results` from the store, one per action). */
export function applySheetResults(state, results, { goneRowIds = [] } = {}) {
  const rows = { ...(state.rows || {}) };
  const errors = new Map();
  for (const result of results) {
    const record = rows[result.rowId] || {};
    if (result.error) {
      errors.set(result.rowId, result.error);
      continue;
    }
    if (result.type === "delete") {
      // Cancelled on purpose: ticking Ready again schedules it fresh.
      rows[result.rowId] = { attempt: record.attempt || 0, uploadId: null };
    } else if (result.type === "update") {
      rows[result.rowId] = { ...record, fingerprint: result.fingerprint };
    } else if (result.type === "create") {
      rows[result.rowId] = { uploadId: result.uploadId, attempt: result.attempt, fingerprint: result.fingerprint };
    }
  }
  for (const rowId of goneRowIds) delete rows[rowId];
  return { rows, errors };
}

// ---------------------------------------------------------------------------
// What each row's Status and Post link say

function when(at, timeZone) {
  if (!at) return "as soon as possible";
  const local = utcToZoned(at, timeZone);
  return `${displayDate(local.date)}, ${displayTime(local.time)}`;
}

function shortReason(value) {
  const text = String(value || "").replace(/\s+/g, " ").trim().replace(/\.$/, "");
  return text.length > 160 ? `${text.slice(0, 157)}…` : text || "the app didn't say why";
}

/** A post link that's safe to put in the sheet. */
export function safeLink(value) {
  try {
    const url = new URL(String(value || ""));
    return url.protocol === "https:" && !url.username && !url.password ? url.toString() : "";
  } catch {
    return "";
  }
}

/** The Status and Post link for one row. */
export function rowStatus(row, { record, upload, note, error, timeZone = "UTC" }) {
  if (!upload && record?.posted) return { status: `Posted ✓ ${record.posted.at ? when(record.posted.at, timeZone) : ""}`.trim(), link: safeLink(record.posted.link) };
  if (upload?.status === "posted") return { status: `Posted ✓ ${upload.postedAt ? when(upload.postedAt, timeZone) : ""}`.trim(), link: safeLink(upload.postUrl) };
  if (upload?.status === "processing") return { status: "Posting now…", link: "" };
  if (row.empty) return { status: "", link: "" };
  if (error) return { status: `Problem: Couldn't schedule it: ${shortReason(error)}.`, link: "" };
  if (note?.kind === "problem") return { status: `Problem: ${note.message}`, link: "" };
  if (note?.kind === "draft") return { status: "Draft: tick Ready to schedule it.", link: "" };
  if (note?.kind === "media") return { status: `Getting the media from Drive… ${Math.max(0, Math.min(99, Math.round(note.percent || 0)))}%`, link: "" };
  if (note?.kind === "removed") return { status: "Removed in Publishing. Change the row to schedule it again.", link: "" };
  if (upload?.status === "failed") return { status: `Failed: ${shortReason(upload.failureReason)}. Change the date or time to try again.`, link: "" };
  if (upload?.status === "queued") {
    if (upload.statusDetail === "waiting_for_companion") return { status: "Waiting for the desktop helper to come online to post it.", link: "" };
    if (upload.statusMessage) return { status: `Waiting: ${shortReason(String(upload.statusMessage).replace(/^Needs you:\s*/, ""))}.`, link: "" };
    return { status: `Scheduled for ${when(upload.scheduledAt, timeZone)}`, link: "" };
  }
  if (record?.uploadId) return { status: "Removed in Publishing. Change the row to schedule it again.", link: "" };
  return { status: "", link: "" };
}

/** Tallies for the Sheet page. */
export function sheetCounts(statuses) {
  const counts = { scheduled: 0, posted: 0, problems: 0, drafts: 0, failed: 0, waiting: 0 };
  for (const { status } of statuses) {
    if (status.startsWith("Scheduled")) counts.scheduled += 1;
    else if (status.startsWith("Posted")) counts.posted += 1;
    else if (status.startsWith("Problem") || status.startsWith("Removed")) counts.problems += 1;
    else if (status.startsWith("Draft")) counts.drafts += 1;
    else if (status.startsWith("Failed")) counts.failed += 1;
    else if (status) counts.waiting += 1;
  }
  return counts;
}

// ---------------------------------------------------------------------------
// Bringing rows from an Excel file

/**
 * Rows of an Excel sheet (header first) as rows of the posting sheet, in its
 * column order. Ready is left unticked so each one is looked at first.
 */
export function rowsFromExcel(grid) {
  const rows = Array.isArray(grid) ? grid : [];
  const headerIndex = rows.slice(0, 6).findIndex((row) => {
    const columns = mapHeader(row);
    return columns.text !== undefined && (columns.date !== undefined || columns.account !== undefined || columns.app !== undefined);
  });
  if (headerIndex < 0) throw new SheetInputError("The Excel file needs a heading row with at least Post text and Date (or Account) columns.");
  const columns = mapHeader(rows[headerIndex]);
  const pick = (row, key) => (columns[key] === undefined ? "" : row[columns[key]] ?? "");
  const out = [];
  for (const row of rows.slice(headerIndex + 1)) {
    const text = cellText(pick(row, "text"));
    const date = pick(row, "date");
    const time = pick(row, "time");
    if (!text && !cellText(date) && !cellText(pick(row, "media"))) continue;
    const parsedDate = parseSheetDate(asNumber(date));
    const parsedTime = parseSheetTime(asNumber(time));
    out.push(SHEET_COLUMNS.map((column) => {
      if (column.key === "date") return parsedDate || cellText(date);
      if (column.key === "time") return parsedTime || cellText(time);
      if (column.key === "ready") return false;
      if (WRITTEN_COLUMNS.includes(column.key)) return "";
      return cellText(pick(row, column.key));
    }));
    if (out.length >= MAX_SHEET_ROWS) break;
  }
  if (!out.length) throw new SheetInputError("No posts were found in the Excel file.");
  return out;
}

// ---------------------------------------------------------------------------
// The "How it works" tab

export function instructionRows(timeZone) {
  return [
    ["How to post from this sheet"],
    [""],
    ["1. One row is one post. Fill Date (double-click for a calendar), Time, App, Account and Post text. Time, App, Account, Media and Kind have dropdowns."],
    [`2. Times are in ${timeZone} (this sheet's time zone: File → Settings). Leave Date and Time empty to post as soon as possible.`],
    [`3. Photos and videos: upload them on AgenticThat's Sheet page (they go into the "${MEDIA_FOLDER_NAME}" folder next to this sheet), then pick the file in Media. Files you add in Google Drive yourself need "Allow new files" on the Sheet page once.`],
    ["4. Instagram and YouTube need a photo or video. YouTube videos and Reddit posts use Title."],
    ["5. Kind (optional): Brand, Niche or Personal. It sorts the post on the Personas content calendar."],
    ["6. Tick Ready when a row is done. AgenticThat checks the sheet every few minutes and schedules every Ready row."],
    ["7. AgenticThat fills Status and Post link, and colours the row: yellow waiting, blue scheduled, green posted, red needs fixing. Don't type in those columns."],
    ["8. To change a scheduled post, edit its row. To cancel it, untick Ready or delete the row."],
    ["9. A posted row doesn't change. To post it again, copy it to a new row."],
  ];
}
