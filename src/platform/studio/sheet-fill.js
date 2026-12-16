// The posting sheet and Create: when a row's Media is a picture or video saved
// from Create and its Post text is empty, the row's text fills in by itself,
// written for the row's app (and the YouTube title and the Kind, when empty).
// Words someone typed are never replaced. Pure: the sheet check writes the cells.

import { captionForApp } from "./studio-model.js";

const KIND_WORDS = { brand: "Brand", niche: "Niche", personal: "Personal" };

/** The Drive file id in a Drive link, or "". */
function linkId(value) {
  const match = /\/d\/([\w-]{20,})|[?&]id=([\w-]{20,})/.exec(String(value || ""));
  return match ? match[1] || match[2] : "";
}

/** The saved post a row's Media means, or null. */
export function savedFor(mediaName, { byName, byId }) {
  const name = String(mediaName || "").trim();
  if (!name) return null;
  const id = linkId(name);
  if (id) return byId.get(id) || null;
  return byName.get(name.toLowerCase()) || null;
}

/**
 * The cells to write: [{ row, column, value }].
 * @param {Array<any>} rows      readSheetRows' rows (each with number, empty, text, mediaName, app, title, kind)
 * @param {Record<string, number>} columns  mapHeader's column indexes
 * @param {{ byName: Map<string, any>, byId: Map<string, any> }} lookup
 */
export function fillCells(rows, columns, lookup) {
  const cells = [];
  if (columns.text === undefined) return cells;
  for (const row of rows) {
    if (row.empty || row.text || !row.mediaName) continue;
    const record = savedFor(row.mediaName, lookup);
    if (!record?.captions) continue;
    const app = row.app || "";
    const words = captionForApp(record.captions, app || (record.video ? "youtube" : "instagram"));
    if (!words) continue;
    cells.push({ row: row.number, column: columns.text, value: words });
    if (columns.title !== undefined && !row.title && ["youtube", "reddit"].includes(app) && record.captions.youtube?.title) {
      cells.push({ row: row.number, column: columns.title, value: record.captions.youtube.title });
    }
    if (columns.kind !== undefined && !row.kind && KIND_WORDS[record.kind]) {
      cells.push({ row: row.number, column: columns.kind, value: KIND_WORDS[record.kind] });
    }
  }
  return cells;
}

/** The same cells written into the values read from the sheet, so this check already uses them. */
export function applyCells(values, cells) {
  const next = values.map((row) => (Array.isArray(row) ? [...row] : []));
  for (const cell of cells) {
    const row = next[cell.row - 1] || (next[cell.row - 1] = []);
    while (row.length <= cell.column) row.push("");
    row[cell.column] = cell.value;
  }
  return next;
}

// ---------------------------------------------------------------------------
// Instant text: the sheet fills the Post text itself, the moment Media and App
// are picked. A hidden "Post texts" tab holds every saved post's text per app,
// and each empty Post text cell holds a formula that looks it up. A minute or
// so later the check turns the shown words into plain text, so they can be
// edited like any other words.

export const TEXTS_TAB = "Post texts";
/** The longest text a cell holds is 50,000 characters. */
const CELL_MAX = 49_000;

/** How a saved post and an app are looked up: "file name|App", in small letters. */
export function textKey(mediaName, appLabel) {
  return `${String(mediaName || "").trim()}|${String(appLabel || "").trim()}`.toLowerCase();
}

/** The Post texts tab's rows: [key, words], one per saved post and app. */
export function textRows(lookup, apps, appLabels) {
  const rows = [];
  for (const record of lookup.byName.values()) {
    if (!record?.captions || !record.name) continue;
    for (const app of apps) {
      const words = captionForApp(record.captions, app);
      if (words && appLabels[app]) rows.push([textKey(record.name, appLabels[app]), words.slice(0, CELL_MAX)]);
    }
  }
  return rows.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function letter(index) {
  let value = index + 1;
  let letters = "";
  while (value > 0) {
    letters = String.fromCharCode(65 + ((value - 1) % 26)) + letters;
    value = Math.floor((value - 1) / 26);
  }
  return letters;
}

/** The Post text formula for one row: the saved post's words for the row's app, or nothing. */
export function textFormula(row, columns) {
  const media = `$${letter(columns.media)}${row}`;
  const app = `$${letter(columns.app)}${row}`;
  return `=IFERROR(XLOOKUP(LOWER(TRIM(${media})&"|"&TRIM(${app})),'${TEXTS_TAB}'!$A:$A,'${TEXTS_TAB}'!$B:$B),"")`;
}

export const isTextFormula = (value) => /^=IFERROR\(XLOOKUP\(.*Post texts/i.test(String(value || ""));

/** A short fingerprint of some words (to see later whether someone changed them). */
export function wordsHash(value) {
  let hash = 0x811c9dc5;
  for (const char of String(value || "")) {
    hash ^= char.codePointAt(0);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36);
}

/** The last row with anything in it, not counting the Post text column (its formulas show nothing). */
export function lastFilledRow(values, textColumn) {
  for (let index = values.length - 1; index >= 1; index -= 1) {
    const row = Array.isArray(values[index]) ? values[index] : [];
    if (row.some((value, column) => column !== textColumn && String(value ?? "").trim() !== "")) return index + 1;
  }
  return 1;
}

/**
 * What to write in the Post text column, rows first..last:
 *   an empty cell          gets the formula
 *   the formula, showing   becomes those words as plain text (remembered as filled in)
 *   words we filled in     go back to the formula when the row's Media or App changed and nobody edited them
 * @returns {{ formulas: Array<{row, column, value}>, words: Array<{row, column, value}>, marks: Record<string, {pair: string, hash: string} | null> }}
 */
export function instantTextCells({ values, formulas, columns, rows = [], marks = {}, first = 2, last }) {
  const out = { formulas: [], words: [], marks: {} };
  if ([columns.text, columns.media, columns.app].some((index) => index === undefined)) return out;
  const rowIds = new Map(rows.map((row) => [row.number, row.rowId]));
  for (let number = first; number <= last; number += 1) {
    const cells = Array.isArray(values[number - 1]) ? values[number - 1] : [];
    const formula = String(formulas[number - first] ?? "");
    const shown = String(cells[columns.text] ?? "");
    const pair = textKey(cells[columns.media], cells[columns.app]);
    const rowId = rowIds.get(number) || "";
    if (!formula && !shown.trim()) {
      out.formulas.push({ row: number, column: columns.text, value: textFormula(number, columns) });
    } else if (isTextFormula(formula)) {
      if (!shown.trim()) continue;
      out.words.push({ row: number, column: columns.text, value: shown });
      if (rowId) out.marks[rowId] = { pair, hash: wordsHash(shown) };
    } else if (rowId && marks[rowId] && marks[rowId].pair !== pair && marks[rowId].hash === wordsHash(shown)) {
      out.formulas.push({ row: number, column: columns.text, value: textFormula(number, columns) });
      out.marks[rowId] = null;
    }
  }
  return out;
}
