// A persona's schedule sheet: what goes in it, and what changed when the
// person saved it. Only Date, Time and App need touching; Post can be edited
// too, and typing "Hold" in Status keeps a post back.

import {
  APP_LABELS,
  appLabel,
  excelDateSerial,
  excelTimeFraction,
  isDate,
  isTime,
  parseApp,
  parseSheetDate,
  parseSheetTime,
  PERSONA_APPS,
  statusAsksHold,
} from "../../../shared/personas.js";
import { readFirstSheet, SheetReadError, writeWorkbook, type CellValue } from "./xlsx.js";

export const SHEET_HEADERS = ["Date", "Time", "App", "Post", "Photo / video", "Status", "Link", "Row ID"] as const;
/** Rows below the last post that still get the App dropdown, for new posts. */
const EXTRA_DROPDOWN_ROWS = 300;

/** A row as the website sends it. */
export type PersonaRowView = {
  id: string;
  date: string;
  time: string;
  app: string;
  text: string;
  hold: boolean;
  status: string;
  note?: string | null;
  link?: string;
  locked?: boolean;
  /** A photo or video from the persona's media folder. */
  media?: { name: string; kind: string; fileName: string; sha256?: string } | null;
};

/** A row as it was written to the sheet, to see later what the person changed. */
export type SheetSnapshotRow = { date: string; time: string; app: string; text: string; hold: boolean; statusText: string };

export type SheetFileRow = { id: string; date: string; time: string; app: string; text: string; statusText: string };

export type SheetChanges = {
  edits: Array<{ id: string; fields: Partial<{ date: string; time: string; app: string; text: string; hold: boolean }> }>;
  creates: Array<{ date: string; time: string; app: string; text: string; hold: boolean }>;
  deletes: string[];
};

export function statusText(row: PersonaRowView) {
  return row.note ? `${row.status}. ${row.note}` : row.status;
}

/** The sheet's bytes for these rows. */
export function buildSheet(personaName: string, rows: PersonaRowView[]) {
  const cells: CellValue[][] = rows.map((row) => [
    isDate(row.date) ? excelDateSerial(row.date) : row.date || null,
    isTime(row.time) ? excelTimeFraction(row.time) : row.time || null,
    PERSONA_APPS.includes(row.app) ? appLabel(row.app) : row.app || null,
    row.text || null,
    row.media?.name || null,
    statusText(row),
    row.link || null,
    row.id,
  ]);
  return writeWorkbook({
    sheetName: personaName,
    columns: [
      { header: "Date", width: 17, style: "date" },
      { header: "Time", width: 11, style: "time" },
      { header: "App", width: 12, style: "plain" },
      { header: "Post", width: 72, style: "wrap" },
      { header: "Photo / video", width: 20, style: "muted" },
      { header: "Status", width: 30, style: "muted" },
      { header: "Link", width: 28, style: "muted" },
      { header: "Row ID", width: 4, style: "muted", hidden: true },
    ],
    rows: cells,
    validations: [{
      column: 2,
      firstRow: 2,
      lastRow: rows.length + 1 + EXTRA_DROPDOWN_ROWS,
      list: PERSONA_APPS.map((app) => APP_LABELS[app as keyof typeof APP_LABELS]),
      prompt: "Pick the app for this post.",
    }],
  });
}

export function snapshotOf(rows: PersonaRowView[]): Record<string, SheetSnapshotRow> {
  return Object.fromEntries(rows.map((row) => [row.id, {
    date: row.date,
    time: row.time,
    app: row.app,
    text: normalizeText(row.text),
    hold: row.hold,
    statusText: statusText(row),
  }]));
}

function normalizeText(value: unknown) {
  return String(value ?? "").replace(/\r\n?/g, "\n").trim();
}

function rawText(value: CellValue | undefined) {
  if (value === null || value === undefined) return "";
  return String(value).trim();
}

/** The sheet's rows, read by their header names (columns can be moved). */
export function readSheet(bytes: Uint8Array): SheetFileRow[] {
  const cells = readFirstSheet(bytes);
  const header = (cells[0] || []).map((value) => rawText(value).toLowerCase());
  const column = (name: string) => header.indexOf(name.toLowerCase());
  const at = { date: column("Date"), time: column("Time"), app: column("App"), post: column("Post"), status: column("Status"), id: column("Row ID") };
  if (at.date < 0 || at.time < 0 || at.app < 0) throw new SheetReadError("The sheet's header row was changed: it needs Date, Time and App.");
  // Without the ids every row would look new (and every old one deleted).
  if (at.id < 0) throw new SheetReadError("The sheet's hidden Row ID column was removed.");
  const rows: SheetFileRow[] = [];
  for (const line of cells.slice(1)) {
    const get = (index: number) => (index < 0 ? undefined : line[index]);
    const dateCell = get(at.date);
    const timeCell = get(at.time);
    const appCell = get(at.app);
    const row: SheetFileRow = {
      id: rawText(get(at.id)),
      date: parseSheetDate(dateCell ?? "") || rawText(dateCell),
      time: parseSheetTime(timeCell ?? "") || rawText(timeCell),
      app: parseApp(appCell) || rawText(appCell),
      text: normalizeText(get(at.post)),
      statusText: rawText(get(at.status)),
    };
    if (!row.date && !row.time && !row.app && !row.text) continue;
    rows.push(row);
  }
  return rows;
}

/**
 * What the person changed since the sheet was written. Rows with a known id
 * are edits; rows without one (or a copied id) are new posts; ids that are
 * gone were deleted. If every known row vanished at once, the file is taken
 * as damaged and nothing is deleted.
 */
export function diffSheet(snapshot: Record<string, SheetSnapshotRow>, fileRows: SheetFileRow[]): SheetChanges {
  const changes: SheetChanges = { edits: [], creates: [], deletes: [] };
  const seen = new Set<string>();
  for (const row of fileRows) {
    const before = row.id ? snapshot[row.id] : undefined;
    if (!before || seen.has(row.id)) {
      changes.creates.push({ date: row.date, time: row.time, app: row.app, text: row.text, hold: statusAsksHold(row.statusText) });
      continue;
    }
    seen.add(row.id);
    const fields: SheetChanges["edits"][number]["fields"] = {};
    if (row.date !== before.date) fields.date = row.date;
    if (row.time !== before.time) fields.time = row.time;
    if (row.app !== before.app) fields.app = row.app;
    if (row.text !== before.text) fields.text = row.text;
    // Status is written by the Companion: only a change to it is the person's.
    if (row.statusText !== before.statusText) {
      const hold = statusAsksHold(row.statusText);
      if (hold !== before.hold) fields.hold = hold;
    }
    if (Object.keys(fields).length) changes.edits.push({ id: row.id, fields });
  }
  const known = Object.keys(snapshot);
  if (seen.size === 0 && known.length >= 3) return { ...changes, deletes: [] };
  changes.deletes = known.filter((id) => !seen.has(id));
  return changes;
}

export function hasChanges(changes: SheetChanges) {
  return changes.edits.length > 0 || changes.creates.length > 0 || changes.deletes.length > 0;
}
