// Google Sheets and Drive calls for posting from a sheet. The access is the
// narrow "drive.file" kind: AgenticThat sees only the sheet and folders it
// made, files uploaded through it, and files the person allows in Google's
// file picker — never the rest of their Drive.

import { KINDS, MEDIA_FOLDER_NAME, SHEET_APPS, SHEET_COLUMNS, columnLetter, instructionRows } from "../sheets/sheet-model.js";
import { APP_LABELS, displayTime } from "../../../services/publishing/queue-runner/shared/personas.js";

const SHEETS = "https://sheets.googleapis.com/v4/spreadsheets";
const DRIVE = "https://www.googleapis.com/drive/v3";
const FOLDER_TYPE = "application/vnd.google-apps.folder";
export const POSTS_SHEET_ID = 101;
export const HELP_SHEET_ID = 102;
export const LISTS_SHEET_ID = 103;
/** The hidden Post texts tab (each saved post's words per app, for the Post text formula). */
export const TEXTS_SHEET_ID = 104;
const TEXTS_TAB = "Post texts";
const LIST_ROWS = 500;

function googleError(message, status) {
  return Object.assign(new Error(message), { status });
}

/** One call to Google, with errors a person can act on. */
async function call(token, url, { method = "GET", body, headers = {}, raw = false, timeout = 20_000 } = {}) {
  let response;
  try {
    response = await fetch(url, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { "content-type": "application/json" } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeout),
    });
  } catch {
    throw googleError("Google didn't answer in time. It will be tried again on the next check.", 503);
  }
  if (raw && response.ok) return response;
  const data = await response.json().catch(() => ({}));
  if (response.ok) return data;
  const reason = String(data?.error?.message || "").slice(0, 200);
  if (response.status === 401) throw googleError("Google access expired or was removed. Connect Google again on the Sheet page.", 401);
  if (response.status === 403 && /has not been used|is disabled/i.test(reason)) throw googleError("The Google Sheets or Drive API isn't turned on for AgenticThat's Google project.", 503);
  if (response.status === 403 && /rate|quota/i.test(reason)) throw googleError("Google asked AgenticThat to slow down. It will check again shortly.", 429);
  if (response.status === 403 || response.status === 404) throw googleError("AgenticThat can't open this file in Google Drive. It may have been deleted, or it wasn't made or allowed through AgenticThat.", 404);
  if (response.status === 429) throw googleError("Google asked AgenticThat to slow down. It will check again shortly.", 429);
  throw googleError(`Google couldn't do that${reason ? `: ${reason}` : ""}.`, response.status >= 500 ? 503 : 400);
}

const quote = (title) => `'${String(title).replace(/'/g, "''")}'`;
const text = (value) => ({ userEnteredValue: { stringValue: String(value) } });
const column = (key) => SHEET_COLUMNS.findIndex((item) => item.key === key);

// ---------------------------------------------------------------------------
// Making the posting sheet

async function createFolder(token, name, parentId) {
  return call(token, `${DRIVE}/files?fields=id,webViewLink`, {
    method: "POST",
    body: { name, mimeType: FOLDER_TYPE, ...(parentId ? { parents: [parentId] } : {}) },
  });
}

/** Times every 15 minutes, for the Time dropdown ("9:00 AM" … "11:45 PM"). Any other time can be typed. */
export const TIME_CHOICES = Array.from({ length: 96 }, (_, index) => {
  const minutes = index * 15;
  return displayTime(`${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`);
});

/** The look of the sheet: raise it when lookRequests changes, and existing sheets get the new look on their next check. */
export const SHEET_LOOK_VERSION = 4;
const LIST_COLUMNS = 6;

/** The Lists tab (hidden): the Account, App, Kind, Media, Time and Who dropdowns read from it. */
export function listValues(accountLabels, apps, mediaNames = [], people = []) {
  const accounts = [...accountLabels].sort((a, b) => a.localeCompare(b));
  const appNames = apps.map((app) => APP_LABELS[app]);
  const media = mediaNames.slice(0, LIST_ROWS - 1);
  const names = [...new Set(people.filter(Boolean))].sort((a, b) => a.localeCompare(b)).slice(0, LIST_ROWS - 1);
  const rows = [["Accounts", "Apps", "Kinds", "Media", "Times", "People"]];
  const count = Math.max(accounts.length, appNames.length, KINDS.length, media.length, TIME_CHOICES.length, names.length);
  for (let index = 0; index < count; index += 1) {
    rows.push([accounts[index] || "", appNames[index] || "", KINDS[index] || "", media[index] || "", TIME_CHOICES[index] || "", names[index] || ""]);
  }
  return rows;
}

const rgb = (red, green, blue) => ({ red, green, blue });
const LOOK = {
  posted: rgb(0.85, 0.95, 0.86),
  scheduled: rgb(0.87, 0.92, 1),
  problem: rgb(1, 0.89, 0.87),
  ready: rgb(1, 0.97, 0.82),
  missing: rgb(1, 0.78, 0.76),
};

/** Made once with the sheet: column widths, the hidden Row ID, the protected columns. */
function layoutRequests() {
  return [
    ...SHEET_COLUMNS.map((item, index) => ({
      updateDimensionProperties: { range: { sheetId: POSTS_SHEET_ID, dimension: "COLUMNS", startIndex: index, endIndex: index + 1 }, properties: { pixelSize: item.width }, fields: "pixelSize" },
    })),
    { updateDimensionProperties: { range: { sheetId: POSTS_SHEET_ID, dimension: "COLUMNS", startIndex: column("rowId"), endIndex: column("rowId") + 1 }, properties: { hiddenByUser: true }, fields: "hiddenByUser" } },
    {
      addProtectedRange: {
        protectedRange: {
          range: { sheetId: POSTS_SHEET_ID, startRowIndex: 0, startColumnIndex: column("status"), endColumnIndex: column("rowId") + 1 },
          description: "AgenticThat fills these columns. Typing here can confuse the schedule.",
          warningOnly: true,
        },
      },
    },
    {
      addProtectedRange: {
        protectedRange: { range: { sheetId: POSTS_SHEET_ID, startRowIndex: 0, endRowIndex: 1 }, description: "AgenticThat finds the columns by these headings.", warningOnly: true },
      },
    },
  ];
}

const HINTS = {
  date: "Double-click for a calendar. Empty Date and Time posts as soon as possible.",
  time: "Pick a time or type one, like 14:30 or 2:30 PM.",
  app: "Pick the app.",
  account: "Pick the account to post from.",
  who: "Who made this post. Pick your name.",
  text: "The post's text (caption).",
  media: "Pick a photo or video from the Media folder. Upload new ones on AgenticThat's Sheet page.",
  title: "YouTube video title. Needed for Reddit.",
  kind: "Optional: Brand, Niche or Personal.",
  ready: "Tick when the post is done. AgenticThat schedules it.",
  status: "Filled in by AgenticThat.",
  link: "Filled in by AgenticThat once it's posted.",
};

/**
 * Dropdowns, formats, hints and colours. Applied to new sheets, and again to
 * older sheets (after removing their colour rules) when SHEET_LOOK_VERSION rises.
 */
function lookRequests() {
  const all = (key) => ({ sheetId: POSTS_SHEET_ID, startRowIndex: 1, startColumnIndex: column(key), endColumnIndex: column(key) + 1 });
  const row = { sheetId: POSTS_SHEET_ID, startRowIndex: 1, startColumnIndex: 0, endColumnIndex: column("link") + 1 };
  const rule = (key, condition, strict = false) => ({
    setDataValidation: { range: all(key), rule: { condition, strict, showCustomUi: true, inputMessage: HINTS[key] } },
  });
  const list = (letter, rows = LIST_ROWS) => ({ type: "ONE_OF_RANGE", values: [{ userEnteredValue: `=Lists!$${letter}$2:$${letter}$${rows}` }] });
  const letter = (key) => columnLetter(column(key));
  const [ready, status] = [letter("ready"), letter("status")];
  const color = (ranges, formula, backgroundColor) => ({
    addConditionalFormatRule: {
      // Added in reverse priority: each one goes on top.
      index: 0,
      rule: { ranges, booleanRule: { condition: { type: "CUSTOM_FORMULA", values: [{ userEnteredValue: formula }] }, format: { backgroundColor } } },
    },
  });
  return [
    { repeatCell: { range: all("date"), cell: { userEnteredFormat: { numberFormat: { type: "DATE", pattern: "ddd, d mmm yyyy" } } }, fields: "userEnteredFormat.numberFormat" } },
    { repeatCell: { range: all("time"), cell: { userEnteredFormat: { numberFormat: { type: "TIME", pattern: "h:mm am/pm" } } }, fields: "userEnteredFormat.numberFormat" } },
    { repeatCell: { range: all("text"), cell: { userEnteredFormat: { wrapStrategy: "WRAP", verticalAlignment: "TOP" } }, fields: "userEnteredFormat(wrapStrategy,verticalAlignment)" } },
    { repeatCell: { range: all("status"), cell: { userEnteredFormat: { wrapStrategy: "WRAP", textFormat: { foregroundColor: rgb(0.2, 0.2, 0.2) } } }, fields: "userEnteredFormat(wrapStrategy,textFormat)" } },
    // A hint on each heading, too.
    {
      updateCells: {
        range: { sheetId: POSTS_SHEET_ID, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: SHEET_COLUMNS.length },
        rows: [{ values: SHEET_COLUMNS.map((item) => ({ note: HINTS[item.key] || "" })) }],
        fields: "note",
      },
    },
    // A real date opens a calendar on double-click. (Google allows "today" only in colour rules, below.)
    rule("date", { type: "DATE_IS_VALID" }),
    rule("time", list("E", TIME_CHOICES.length + 1)),
    rule("app", list("B")),
    rule("account", list("A")),
    rule("media", list("D")),
    rule("who", list("F")),
    rule("kind", { type: "ONE_OF_LIST", values: KINDS.map((kind) => ({ userEnteredValue: kind })) }),
    rule("ready", { type: "BOOLEAN" }, true),
    // The whole row says where it stands.
    color([row], `=AND($${ready}2=TRUE,$${status}2="")`, LOOK.ready),
    color([row], `=LEFT($${status}2,9)="Scheduled"`, LOOK.scheduled),
    color([row], `=OR(LEFT($${status}2,7)="Problem",LEFT($${status}2,6)="Failed",LEFT($${status}2,7)="Removed")`, LOOK.problem),
    color([row], `=LEFT($${status}2,6)="Posted"`, LOOK.posted),
    // A date that has passed.
    color([all("date")], `=AND(ISNUMBER($${letter("date")}2),$${letter("date")}2<TODAY())`, LOOK.missing),
    // Ticked but missing what every post needs.
    color([all("account")], `=AND($${ready}2=TRUE,LEN($${letter("account")}2)=0)`, LOOK.missing),
    color([all("text")], `=AND($${ready}2=TRUE,LEN($${letter("text")}2)=0)`, LOOK.missing),
  ];
}

/** Gives an older sheet the current look: its colour rules are replaced; widths and protections stay. */
export async function refreshSheetLook(token, spreadsheetId) {
  const meta = await call(token, `${SHEETS}/${spreadsheetId}?fields=sheets(properties(sheetId,title,gridProperties(columnCount)),conditionalFormats)`);
  const posts = (meta.sheets || []).find((sheet) => sheet.properties?.sheetId === POSTS_SHEET_ID);
  const lists = (meta.sheets || []).find((sheet) => sheet.properties?.sheetId === LISTS_SHEET_ID);
  if (!posts || !lists) throw googleError("The sheet's Posts or Lists tab is missing.", 409);
  // A sheet made before the Who column: it goes in after Account.
  const head = await call(token, `${SHEETS}/${spreadsheetId}/values/${encodeURIComponent(`${quote(posts.properties.title)}!1:1`)}`);
  const headers = (head.values?.[0] || []).map((value) => String(value).trim().toLowerCase());
  if (!headers.includes("who")) {
    const at = column("who");
    await call(token, `${SHEETS}/${spreadsheetId}:batchUpdate`, {
      method: "POST",
      body: {
        requests: [
          { insertDimension: { range: { sheetId: POSTS_SHEET_ID, dimension: "COLUMNS", startIndex: at, endIndex: at + 1 }, inheritFromBefore: true } },
          { updateCells: { range: { sheetId: POSTS_SHEET_ID, startRowIndex: 0, endRowIndex: 1, startColumnIndex: at, endColumnIndex: at + 1 }, rows: [{ values: [{ ...text("Who"), userEnteredFormat: { textFormat: { bold: true }, backgroundColor: { red: 0.93, green: 0.95, blue: 1 } } }] }], fields: "userEnteredValue,userEnteredFormat" } },
          { updateDimensionProperties: { range: { sheetId: POSTS_SHEET_ID, dimension: "COLUMNS", startIndex: at, endIndex: at + 1 }, properties: { pixelSize: SHEET_COLUMNS[at].width }, fields: "pixelSize" } },
          { repeatCell: { range: { sheetId: POSTS_SHEET_ID, startRowIndex: 1, startColumnIndex: at, endColumnIndex: at + 1 }, cell: { userEnteredValue: null, dataValidation: null }, fields: "userEnteredValue,dataValidation" } },
        ],
      },
    });
  }
  const removeColors = (posts.conditionalFormats || []).map(() => ({ deleteConditionalFormatRule: { sheetId: POSTS_SHEET_ID, index: 0 } }));
  const widenLists = (lists.properties.gridProperties?.columnCount || 0) < LIST_COLUMNS
    ? [{ updateSheetProperties: { properties: { sheetId: LISTS_SHEET_ID, gridProperties: { rowCount: LIST_ROWS, columnCount: LIST_COLUMNS } }, fields: "gridProperties(rowCount,columnCount)" } }]
    : [];
  await call(token, `${SHEETS}/${spreadsheetId}:batchUpdate`, { method: "POST", body: { requests: [...removeColors, ...widenLists, ...lookRequests()] } });
}

/**
 * Makes "AgenticThat – <company>" in the person's Drive with the posting
 * sheet and a Media folder inside it.
 */
export async function createPostingSheet(token, { companyName, timeZone, locale = "", accountLabels = [], apps = SHEET_APPS, people = [] }) {
  const name = String(companyName || "My company").replace(/\s+/g, " ").trim().slice(0, 80) || "My company";
  const folder = await createFolder(token, `AgenticThat – ${name}`);
  const media = await createFolder(token, MEDIA_FOLDER_NAME, folder.id);
  const lists = listValues(accountLabels, apps, [], people);
  const spreadsheet = await call(token, SHEETS, {
    method: "POST",
    body: {
      // The locale decides how typed dates are read: en_IN reads 04/12/2026 as 4 December.
      properties: { title: `${name} – Posts`, timeZone, ...(locale ? { locale } : {}) },
      sheets: [
        {
          properties: { sheetId: POSTS_SHEET_ID, title: "Posts", index: 0, gridProperties: { rowCount: 1000, columnCount: SHEET_COLUMNS.length, frozenRowCount: 1 }, tabColorStyle: { rgbColor: { red: 0.2, green: 0.45, blue: 0.95 } } },
          data: [{
            startRow: 0,
            startColumn: 0,
            rowData: [{ values: SHEET_COLUMNS.map((item) => ({ ...text(item.header), userEnteredFormat: { textFormat: { bold: true }, backgroundColor: { red: 0.93, green: 0.95, blue: 1 } } })) }],
          }],
        },
        {
          properties: { sheetId: HELP_SHEET_ID, title: "How it works", index: 1, gridProperties: { rowCount: 30, columnCount: 1 } },
          data: [{ startRow: 0, startColumn: 0, rowData: instructionRows(timeZone).map(([line], index) => ({ values: [{ ...text(line), ...(index === 0 ? { userEnteredFormat: { textFormat: { bold: true, fontSize: 13 } } } : {}) }] })) }],
        },
        {
          properties: { sheetId: LISTS_SHEET_ID, title: "Lists", index: 2, hidden: true, gridProperties: { rowCount: LIST_ROWS, columnCount: LIST_COLUMNS } },
          data: [{ startRow: 0, startColumn: 0, rowData: lists.map((row) => ({ values: row.map(text) })) }],
        },
      ],
    },
  });
  await call(token, `${SHEETS}/${spreadsheet.spreadsheetId}:batchUpdate`, {
    method: "POST",
    body: { requests: [...layoutRequests(), ...lookRequests(), { updateDimensionProperties: { range: { sheetId: HELP_SHEET_ID, dimension: "COLUMNS", startIndex: 0, endIndex: 1 }, properties: { pixelSize: 900 }, fields: "pixelSize" } }] },
  });
  // Into the company's folder, beside Media (tried again on each sharing check).
  try {
    await placeInFolder(token, spreadsheet.spreadsheetId, folder.id);
  } catch (error) {
    console.warn("The sheet couldn't be moved into the company folder", error instanceof Error ? error.message : error);
  }
  return {
    spreadsheetId: spreadsheet.spreadsheetId,
    url: spreadsheet.spreadsheetUrl,
    title: spreadsheet.properties?.title || `${name} – Posts`,
    timeZone,
    postsSheetId: POSTS_SHEET_ID,
    folderId: folder.id,
    folderUrl: folder.webViewLink || `https://drive.google.com/drive/folders/${folder.id}`,
    mediaFolderId: media.id,
    mediaFolderUrl: media.webViewLink || `https://drive.google.com/drive/folders/${media.id}`,
    lookVersion: SHEET_LOOK_VERSION,
  };
}

/** Rewrites the dropdown lists when the workspace's accounts or the Media folder's files change. */
export async function writeLists(token, spreadsheetId, { accountLabels = [], apps = SHEET_APPS, mediaNames = [], people = [] }) {
  const rows = listValues(accountLabels, apps, mediaNames, people);
  await call(token, `${SHEETS}/${spreadsheetId}/values/${encodeURIComponent(`Lists!A1:F${LIST_ROWS}`)}:clear`, { method: "POST", body: {} });
  await call(token, `${SHEETS}/${spreadsheetId}/values/${encodeURIComponent(`Lists!A1:F${rows.length}`)}?valueInputOption=RAW`, { method: "PUT", body: { values: rows } });
}

// ---------------------------------------------------------------------------
// Reading and writing rows

/** The sheet's time zone and the Posts tab's grid (header first). */
export async function readPostingSheet(token, spreadsheetId, postsSheetId = POSTS_SHEET_ID) {
  const meta = await call(token, `${SHEETS}/${spreadsheetId}?fields=properties(title,timeZone),sheets(properties(sheetId,title))`);
  const posts = (meta.sheets || []).find((sheet) => sheet.properties?.sheetId === postsSheetId) || (meta.sheets || [])[0];
  if (!posts) throw googleError("The sheet has no tabs.", 409);
  const range = `${quote(posts.properties.title)}!A1:${columnLetter(Math.max(SHEET_COLUMNS.length + 8, 20) - 1)}`;
  const data = await call(token, `${SHEETS}/${spreadsheetId}/values/${encodeURIComponent(range)}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER&majorDimension=ROWS`);
  return {
    title: meta.properties?.title || "",
    timeZone: meta.properties?.timeZone || "UTC",
    postsTitle: posts.properties.title,
    values: Array.isArray(data.values) ? data.values : [],
  };
}

/** Writes cells: [{ row, column (index), value }]. With raw, words go in exactly as they are (never read as a formula or number). */
export async function writeCells(token, spreadsheetId, postsTitle, cells, { raw = false } = {}) {
  for (let start = 0; start < cells.length; start += 500) {
    const data = cells.slice(start, start + 500).map((cell) => ({
      range: `${quote(postsTitle)}!${columnLetter(cell.column)}${cell.row}`,
      values: [[cell.value]],
    }));
    await call(token, `${SHEETS}/${spreadsheetId}/values:batchUpdate`, {
      method: "POST",
      body: { valueInputOption: raw ? "RAW" : "USER_ENTERED", data },
    });
  }
}

/** Writes rows from a row number down (the first free row: Post text formulas don't count as filled). */
export async function writeRows(token, spreadsheetId, postsTitle, startRow, rows) {
  const range = `${quote(postsTitle)}!A${startRow}:${columnLetter(SHEET_COLUMNS.length - 1)}${startRow + rows.length - 1}`;
  return call(token, `${SHEETS}/${spreadsheetId}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`, { method: "PUT", body: { values: rows } });
}

/** The Post text column as written (formulas as formulas), rows first..last. */
export async function readTextFormulas(token, spreadsheetId, postsTitle, column, first, last) {
  const letter = columnLetter(column);
  const range = `${quote(postsTitle)}!${letter}${first}:${letter}${last}`;
  const data = await call(token, `${SHEETS}/${spreadsheetId}/values/${encodeURIComponent(range)}?valueRenderOption=FORMULA&majorDimension=COLUMNS`);
  return Array.isArray(data.values?.[0]) ? data.values[0].map((value) => String(value ?? "")) : [];
}

/** Rewrites the hidden Post texts tab (made on first use): [key, words] rows. */
export async function writeTexts(token, spreadsheetId, rows) {
  const meta = await call(token, `${SHEETS}/${spreadsheetId}?fields=sheets(properties(sheetId))`);
  const has = (meta.sheets || []).some((sheet) => sheet.properties?.sheetId === TEXTS_SHEET_ID);
  const gridProperties = { rowCount: Math.max(100, rows.length + 50), columnCount: 2 };
  await call(token, `${SHEETS}/${spreadsheetId}:batchUpdate`, {
    method: "POST",
    body: {
      requests: [has
        ? { updateSheetProperties: { properties: { sheetId: TEXTS_SHEET_ID, gridProperties }, fields: "gridProperties(rowCount,columnCount)" } }
        : { addSheet: { properties: { sheetId: TEXTS_SHEET_ID, title: TEXTS_TAB, hidden: true, gridProperties } } }],
    },
  });
  await call(token, `${SHEETS}/${spreadsheetId}/values/${encodeURIComponent(`${quote(TEXTS_TAB)}!A:B`)}:clear`, { method: "POST", body: {} });
  if (rows.length) {
    await call(token, `${SHEETS}/${spreadsheetId}/values/${encodeURIComponent(`${quote(TEXTS_TAB)}!A1:B${rows.length}`)}?valueInputOption=RAW`, { method: "PUT", body: { values: rows } });
  }
}

/** Adds rows under the last filled row of the Posts tab. */
export async function appendRows(token, spreadsheetId, postsTitle, rows) {
  const range = `${quote(postsTitle)}!A1:${columnLetter(SHEET_COLUMNS.length - 1)}1`;
  return call(token, `${SHEETS}/${spreadsheetId}/values/${encodeURIComponent(range)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`, {
    method: "POST",
    body: { values: rows },
  });
}

// ---------------------------------------------------------------------------
// Media

const FILE_FIELDS = "id,name,mimeType,size,modifiedTime,trashed,parents";

function fileOf(item) {
  return {
    id: String(item.id),
    name: String(item.name || ""),
    mimeType: String(item.mimeType || ""),
    size: Number(item.size) || 0,
    version: String(item.modifiedTime || ""),
    trashed: Boolean(item.trashed),
    parents: Array.isArray(item.parents) ? item.parents.map(String) : [],
  };
}

/** The files in the Media folder that AgenticThat may open. */
export async function listMediaFiles(token, folderId) {
  const files = [];
  let pageToken = "";
  for (let page = 0; page < 10; page += 1) {
    const url = new URL(`${DRIVE}/files`);
    url.searchParams.set("q", `'${folderId}' in parents and trashed = false`);
    url.searchParams.set("fields", `nextPageToken,files(${FILE_FIELDS})`);
    url.searchParams.set("pageSize", "1000");
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const data = await call(token, url.toString());
    files.push(...(data.files || []).map(fileOf));
    pageToken = String(data.nextPageToken || "");
    if (!pageToken) break;
  }
  return files;
}

/** The files in a folder and the folders inside it (a few levels, a limited number of folders). */
export async function listFolderTree(token, folderId, { depth = 3, maxFolders = 25 } = {}) {
  const files = [];
  let level = [folderId];
  let seen = 0;
  for (let step = 0; step <= depth && level.length; step += 1) {
    const next = [];
    for (const id of level) {
      if (seen >= maxFolders) break;
      seen += 1;
      for (const item of await listMediaFiles(token, id)) {
        if (item.mimeType === FOLDER_TYPE) next.push(item.id);
        else files.push(item);
      }
    }
    level = next;
  }
  return files;
}

export async function getDriveFile(token, fileId) {
  return fileOf(await call(token, `${DRIVE}/files/${encodeURIComponent(fileId)}?fields=${FILE_FIELDS}`));
}

/** Bytes start..end (inclusive) of a Drive file. */
export async function downloadRange(token, fileId, start, end) {
  const response = await call(token, `${DRIVE}/files/${encodeURIComponent(fileId)}?alt=media`, {
    raw: true,
    headers: { range: `bytes=${start}-${end}` },
    timeout: 60_000,
  });
  const bytes = new Uint8Array(await response.arrayBuffer());
  // A server that ignores Range sends the whole file: keep only the part asked for.
  if (response.status === 200 && bytes.length > end - start + 1) return bytes.subarray(start, end + 1);
  return bytes;
}

export async function revokeGoogleToken(token) {
  await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, { method: "POST", signal: AbortSignal.timeout(8_000) }).catch(() => undefined);
}

// ---------------------------------------------------------------------------
// Drive's notices: Google posts to `address` whenever the sheet changes.
// Needs the site's domain verified for the Google Cloud project.

export async function watchFile(token, fileId, { id, address, token: channelToken, expiration }) {
  const data = await call(token, `${DRIVE}/files/${encodeURIComponent(fileId)}/watch`, {
    method: "POST",
    body: { id, type: "web_hook", address, token: channelToken, expiration: String(expiration) },
  });
  return { resourceId: String(data.resourceId || ""), expiration: Number(data.expiration) || expiration };
}

export async function stopWatch(token, { channelId, resourceId }) {
  await call(token, `${DRIVE}/channels/stop`, { method: "POST", body: { id: channelId, resourceId } }).catch(() => undefined);
}

// ---------------------------------------------------------------------------
// Saving files into the company's AgenticThat folder (persona photos, say)

/** The folder called `name` inside `parentId` that AgenticThat made, or a new one. */
export async function ensureFolder(token, name, parentId) {
  const url = new URL(`${DRIVE}/files`);
  const safe = String(name).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  url.searchParams.set("q", `'${parentId}' in parents and name = '${safe}' and mimeType = '${FOLDER_TYPE}' and trashed = false`);
  url.searchParams.set("fields", "files(id,webViewLink)");
  const data = await call(token, url.toString());
  if (data.files?.[0]?.id) return { id: String(data.files[0].id), url: String(data.files[0].webViewLink || "") };
  const folder = await createFolder(token, name, parentId);
  return { id: String(folder.id), url: String(folder.webViewLink || "") };
}

/** Uploads one small file (up to a few MB) into a folder. */
export async function uploadFile(token, { name, mimeType, parentId, bytes }) {
  const boundary = `agenticthat${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  const head = Buffer.from(
    `--${boundary}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: [parentId] })}\r\n`
    + `--${boundary}\r\ncontent-type: ${mimeType}\r\n\r\n`,
  );
  const body = Buffer.concat([head, Buffer.from(bytes), Buffer.from(`\r\n--${boundary}--`)]);
  let response;
  try {
    response = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": `multipart/related; boundary=${boundary}` },
      body,
      signal: AbortSignal.timeout(60_000),
    });
  } catch {
    throw googleError("Google didn't answer in time. Try again.", 503);
  }
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) throw googleError("Google access expired or was removed. Connect Google again on the Sheet page.", 401);
  if (!response.ok) throw googleError(`Google Drive couldn't save ${name}${data?.error?.message ? `: ${String(data.error.message).slice(0, 160)}` : ""}.`, response.status >= 500 ? 503 : 400);
  return { id: String(data.id), name: String(data.name || name), url: String(data.webViewLink || "") };
}

/** A whole (small) Drive file. */
export async function downloadFile(token, fileId) {
  const response = await call(token, `${DRIVE}/files/${encodeURIComponent(fileId)}?alt=media`, { raw: true, timeout: 30_000 });
  return { bytes: Buffer.from(await response.arrayBuffer()), mimeType: String(response.headers.get("content-type") || "application/octet-stream").split(";")[0] };
}

// ---------------------------------------------------------------------------
// Sharing the company's AgenticThat folder with the team

/**
 * Lets `email` edit a file or folder AgenticThat made (and everything in it).
 * Google emails them a link. Returns the permission id. An address without a
 * Google account fails with `code: "no_google"`.
 */
export async function shareFile(token, fileId, email, { message = "", notify = true } = {}) {
  const url = new URL(`${DRIVE}/files/${encodeURIComponent(fileId)}/permissions`);
  url.searchParams.set("sendNotificationEmail", notify ? "true" : "false");
  url.searchParams.set("fields", "id");
  if (message && notify) url.searchParams.set("emailMessage", message.slice(0, 500));
  let response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ type: "user", role: "writer", emailAddress: email }),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw googleError("Google didn't answer in time.", 503);
  }
  const data = await response.json().catch(() => ({}));
  if (response.ok && data.id) return String(data.id);
  const reason = String(data?.error?.message || "");
  const codes = (data?.error?.errors || []).map((item) => String(item?.reason || ""));
  if (response.status === 401) throw googleError("Google access expired or was removed. Connect Google again on the Sheet page.", 401);
  if (codes.includes("invalidSharingRequest") || /google account/i.test(reason)) {
    throw Object.assign(googleError(`${email} has no Google account yet.`, 400), { code: "no_google" });
  }
  throw googleError(`Google Drive couldn't share the folder with ${email}${reason ? `: ${reason.slice(0, 160)}` : ""}.`, response.status >= 500 ? 503 : 400);
}

/** Takes someone's access away again (already gone is fine). */
export async function unshareFile(token, fileId, permissionId) {
  let response;
  try {
    response = await fetch(`${DRIVE}/files/${encodeURIComponent(fileId)}/permissions/${encodeURIComponent(permissionId)}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw googleError("Google didn't answer in time.", 503);
  }
  if (response.ok || response.status === 404) return;
  if (response.status === 401) throw googleError("Google access expired or was removed. Connect Google again on the Sheet page.", 401);
  throw googleError("Google Drive couldn't take the access away.", response.status >= 500 ? 503 : 400);
}

/** Takes away access by link ("Anyone with the link"), so only the people it's shared with get in. */
export async function closeLinkAccess(token, fileId) {
  const url = new URL(`${DRIVE}/files/${encodeURIComponent(fileId)}/permissions`);
  url.searchParams.set("fields", "permissions(id,type)");
  const data = await call(token, url.toString());
  for (const permission of data.permissions || []) {
    if (permission.type === "anyone") await unshareFile(token, fileId, permission.id);
  }
}

/**
 * Puts a file or folder inside `folderId` if it isn't there yet (only
 * there). Returns true when it was moved. Errors keep Google's reason.
 */
export async function placeInFolder(token, fileId, folderId) {
  const { parents = [] } = await call(token, `${DRIVE}/files/${encodeURIComponent(fileId)}?fields=parents`);
  if (parents.length === 1 && parents[0] === folderId) return false;
  const url = new URL(`${DRIVE}/files/${encodeURIComponent(fileId)}`);
  url.searchParams.set("addParents", folderId);
  const remove = parents.filter((id) => id !== folderId);
  if (remove.length) url.searchParams.set("removeParents", remove.join(","));
  url.searchParams.set("fields", "id");
  let response;
  try {
    response = await fetch(url, {
      method: "PATCH",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: "{}",
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw googleError("Google didn't answer in time.", 503);
  }
  if (response.ok) return true;
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) throw googleError("Google access expired or was removed. Connect Google again on the Sheet page.", 401);
  throw googleError(`Google Drive wouldn't move it into the company folder. Google said: "${String(data?.error?.message || "no reason given").slice(0, 200)}" (${response.status}).`, response.status >= 500 ? 503 : 400);
}
