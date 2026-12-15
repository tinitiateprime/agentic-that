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
