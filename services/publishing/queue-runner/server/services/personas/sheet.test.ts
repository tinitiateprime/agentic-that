import assert from "node:assert/strict";
import test from "node:test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { excelDateSerial, excelTimeFraction } from "../../../shared/personas.js";
import { buildSheet, diffSheet, readSheet, snapshotOf, type PersonaRowView } from "./sheet.js";
import { readFirstSheet, SheetReadError } from "./xlsx.js";

const rows: PersonaRowView[] = [
  { id: "row_a", date: "2026-12-02", time: "09:30", app: "linkedin", text: "Your resume gets 6 seconds.\n\nMake them count.", hold: false, status: "Scheduled", link: "" },
  { id: "row_b", date: "2026-12-02", time: "18:30", app: "x", text: "Practise <one> answer & smile", hold: true, status: "Hold", link: "" },
  { id: "row_c", date: "31-31-2026", time: "09:00", app: "TikTok", text: "", hold: false, status: "⚠ Date not readable", note: "Typed by hand" },
];

test("the sheet is a real workbook with dates, times, a dropdown and a hidden id column", () => {
  const bytes = buildSheet("Placement Coach", rows);
  const files = unzipSync(bytes);
  const sheet = strFromU8(files["xl/worksheets/sheet1.xml"]);
  assert.match(sheet, /<dataValidation type="list"[^>]*sqref="C2:C304"><formula1>&quot;LinkedIn,X,Facebook,Instagram,YouTube,Reddit&quot;<\/formula1>/);
  assert.match(sheet, /<col min="7" max="7" width="4" customWidth="1" hidden="1"\/>/);
  assert.match(sheet, /<pane ySplit="1"/);
  assert.match(sheet, new RegExp(`<c r="A2" s="2"><v>${excelDateSerial("2026-12-02")}</v></c>`));
  assert.match(sheet, /Practise &lt;one&gt; answer &amp; smile/);
  assert.match(strFromU8(files["xl/workbook.xml"]), /<sheet name="Placement Coach"/);
});

test("what was written reads back the same, so an untouched sheet has no changes", () => {
  const fileRows = readSheet(buildSheet("Coach", rows));
  assert.deepEqual(fileRows.map((row) => [row.id, row.date, row.time, row.app]), [
    ["row_a", "2026-12-02", "09:30", "linkedin"],
    ["row_b", "2026-12-02", "18:30", "x"],
    ["row_c", "31-31-2026", "09:00", "TikTok"],
  ]);
  assert.equal(fileRows[0].text, "Your resume gets 6 seconds.\n\nMake them count.");
  assert.equal(fileRows[2].statusText, "⚠ Date not readable. Typed by hand");
  assert.deepEqual(diffSheet(snapshotOf(rows), fileRows), { edits: [], creates: [], deletes: [] });
});

/** The sheet as Excel saves it: shared strings, styles it chose, rich text. */
function excelSaved(sheetRows: string, sharedStrings: string[]) {
  const shared = sharedStrings.map((value) => (value.startsWith("<r>") ? `<si>${value}</si>` : `<si><t xml:space="preserve">${value}</t></si>`)).join("");
  return zipSync({
    "[Content_Types].xml": strToU8("<Types/>"),
    "xl/workbook.xml": strToU8(`<workbook xmlns:r="r"><sheets><sheet name="Coach" sheetId="1" r:id="rId3"/></sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8(`<Relationships><Relationship Id="rId3" Type="worksheet" Target="/xl/worksheets/sheet9.xml"/></Relationships>`),
    "xl/sharedStrings.xml": strToU8(`<sst count="${sharedStrings.length}">${shared}</sst>`),
    "xl/worksheets/sheet9.xml": strToU8(`<worksheet><sheetData>${sheetRows}</sheetData></worksheet>`),
  });
}

test("a sheet saved by Excel is read: moved columns, shared and rich text, typed dates", () => {
  const bytes = excelSaved([
    // Columns moved: App first.
    `<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c><c r="E1" t="s"><v>4</v></c><c r="G1" t="s"><v>5</v></c></row>`,
    `<row r="2"><c r="A2" t="s"><v>6</v></c><c r="B2" s="3"><v>${excelDateSerial("2026-12-03")}</v></c><c r="C2" s="4"><v>${excelTimeFraction("10:15")}</v></c><c r="D2" t="s"><v>7</v></c><c r="E2" t="s"><v>8</v></c><c r="G2" t="s"><v>9</v></c></row>`,
    `<row r="4"><c r="A4" t="s"><v>10</v></c><c r="B4" t="s"><v>11</v></c><c r="C4" t="s"><v>12</v></c></row>`,
    `<row r="5"/>`,
  ].join(""), [
    "App", "Date", "Time", "Post", "Status", "Row ID",
    "Twitter", "<r><rPr><b/></rPr><t>Bold </t></r><r><t>words</t></r>", "Scheduled", "row_a",
    "Facebook", "06-12-2026", "6:30 pm",
  ]);
  const fileRows = readSheet(bytes);
  assert.deepEqual(fileRows, [
    { id: "row_a", date: "2026-12-03", time: "10:15", app: "x", text: "Bold words", statusText: "Scheduled" },
    { id: "", date: "2026-12-06", time: "18:30", app: "facebook", text: "", statusText: "" },
  ]);
});

test("changes are edits, new rows, holds and deletions", () => {
  const snapshot = snapshotOf(rows);
  const changes = diffSheet(snapshot, [
    { id: "row_a", date: "2026-12-03", time: "09:30", app: "x", text: "Your resume gets 6 seconds.\n\nMake them count.", statusText: "hold" },
    { id: "row_a", date: "2026-12-04", time: "09:30", app: "x", text: "Copied row", statusText: "" },
    { id: "", date: "2026-12-05", time: "11:00", app: "linkedin", text: "", statusText: "" },
  ]);
  assert.deepEqual(changes, {
    edits: [{ id: "row_a", fields: { date: "2026-12-03", app: "x", hold: true } }],
    creates: [
      { date: "2026-12-04", time: "09:30", app: "x", text: "Copied row", hold: false },
      { date: "2026-12-05", time: "11:00", app: "linkedin", text: "", hold: false },
    ],
    deletes: ["row_b", "row_c"],
  });
});

test("clearing Hold releases a post; the written status alone never changes hold", () => {
  const snapshot = snapshotOf(rows);
  const untouched = diffSheet(snapshot, [
    { id: "row_a", date: "2026-12-02", time: "09:30", app: "linkedin", text: "Your resume gets 6 seconds.\n\nMake them count.", statusText: "Scheduled" },
    { id: "row_b", date: "2026-12-02", time: "18:30", app: "x", text: "Practise <one> answer & smile", statusText: "" },
    { id: "row_c", date: "31-31-2026", time: "09:00", app: "TikTok", text: "", statusText: "⚠ Date not readable. Typed by hand" },
  ]);
  assert.deepEqual(untouched.edits, [{ id: "row_b", fields: { hold: false } }]);
  assert.deepEqual(untouched.deletes, []);
});

test("a sheet with every known row gone deletes nothing; a missing id column is refused", () => {
  const snapshot = snapshotOf(rows);
  assert.deepEqual(diffSheet(snapshot, []).deletes, []);
  const withoutIds = excelSaved(`<row r="1"><c r="A1" t="inlineStr"><is><t>Date</t></is></c><c r="B1" t="inlineStr"><is><t>Time</t></is></c><c r="C1" t="inlineStr"><is><t>App</t></is></c></row>`, []);
  assert.throws(() => readSheet(withoutIds), SheetReadError);
  assert.throws(() => readFirstSheet(new Uint8Array([1, 2, 3])), SheetReadError);
});
