// A small .xlsx writer and reader for persona schedule sheets: one sheet,
// styled header, date and time cells Excel understands, a dropdown column and
// a hidden id column. The reader takes the file back after Excel (or LibreOffice,
// or Google Sheets' download) has saved it, whatever way it stored the text.

import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";

export type CellValue = string | number | null;
export type CellStyle = "default" | "header" | "date" | "time" | "wrap" | "muted" | "plain";

export type SheetColumn = { header: string; width: number; hidden?: boolean; style: CellStyle };
export type SheetValidation = { column: number; firstRow: number; lastRow: number; list: string[]; prompt?: string };

export type SheetSpec = {
  sheetName: string;
  columns: SheetColumn[];
  rows: CellValue[][];
  validations?: SheetValidation[];
};

const STYLE_INDEX: Record<CellStyle, number> = { default: 0, header: 1, date: 2, time: 3, wrap: 4, muted: 5, plain: 6 };

function escapeXml(value: string) {
  return value
    // Characters XML 1.0 can't hold at all.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function columnLetter(index: number) {
  let letters = "";
  let number = index + 1;
  while (number > 0) {
    const remainder = (number - 1) % 26;
    letters = String.fromCharCode(65 + remainder) + letters;
    number = Math.floor((number - 1) / 26);
  }
  return letters;
}

function columnIndex(letters: string) {
  let index = 0;
  for (const letter of letters.toUpperCase()) index = index * 26 + (letter.charCodeAt(0) - 64);
  return index - 1;
}

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="2"><numFmt numFmtId="164" formatCode="ddd dd mmm yyyy"/><numFmt numFmtId="165" formatCode="h:mm AM/PM"/></numFmts>
<fonts count="3"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font><font><sz val="10"/><color rgb="FF6B7280"/><name val="Calibri"/><family val="2"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1F3A5F"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FFD1D5DB"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="7">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="top"/></xf>
<xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="top"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="2" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="top"/></xf>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

function cellXml(value: CellValue, reference: string, style: number) {
  const styleAttribute = style ? ` s="${style}"` : "";
  if (value === null || value === undefined || value === "") return style ? `<c r="${reference}"${styleAttribute}/>` : "";
  if (typeof value === "number" && Number.isFinite(value)) return `<c r="${reference}"${styleAttribute}><v>${value}</v></c>`;
  return `<c r="${reference}"${styleAttribute} t="inlineStr"><is><t xml:space="preserve">${escapeXml(String(value))}</t></is></c>`;
}

/** The workbook as .xlsx bytes. */
export function writeWorkbook(spec: SheetSpec): Uint8Array {
  const lastColumn = columnLetter(spec.columns.length - 1);
  const lastRow = spec.rows.length + 1;
  const columns = spec.columns
    .map((column, index) => `<col min="${index + 1}" max="${index + 1}" width="${column.width}" customWidth="1"${column.hidden ? ' hidden="1"' : ""}/>`)
    .join("");
  const header = `<row r="1" ht="22" customHeight="1">${spec.columns.map((column, index) => cellXml(column.header, `${columnLetter(index)}1`, STYLE_INDEX.header)).join("")}</row>`;
  const body = spec.rows.map((row, rowIndex) => {
    const number = rowIndex + 2;
    const cells = spec.columns.map((column, index) => cellXml(row[index] ?? null, `${columnLetter(index)}${number}`, STYLE_INDEX[column.style])).join("");
    return `<row r="${number}">${cells}</row>`;
  }).join("");
  const validations = (spec.validations || []).map((validation) => {
    const letter = columnLetter(validation.column);
    const formula = `"${validation.list.join(",")}"`;
    const prompt = validation.prompt
      ? ` showInputMessage="1" promptTitle="${escapeXml(spec.columns[validation.column]?.header || "")}" prompt="${escapeXml(validation.prompt)}"`
      : "";
    return `<dataValidation type="list" allowBlank="1" showErrorMessage="1" errorStyle="warning" errorTitle="Pick from the list" error="Choose one of the apps in the list."${prompt} sqref="${letter}${validation.firstRow}:${letter}${validation.lastRow}"><formula1>${escapeXml(formula)}</formula1></dataValidation>`;
  }).join("");
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<dimension ref="A1:${lastColumn}${lastRow}"/>
<sheetViews><sheetView workbookViewId="0" tabSelected="1"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="15"/>
<cols>${columns}</cols>
<sheetData>${header}${body}</sheetData>
<autoFilter ref="A1:${lastColumn}${lastRow}"/>
${validations ? `<dataValidations count="${spec.validations!.length}">${validations}</dataValidations>` : ""}
<pageMargins left="0.5" right="0.5" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>
</worksheet>`;
  const sheetName = escapeXml(spec.sheetName.replace(/[\\/?*[\]:]/g, " ").slice(0, 31) || "Schedule");
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`),
    "_rels/.rels": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    "xl/workbook.xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets><sheet name="${sheetName}" sheetId="1" r:id="rId1"/></sheets><definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'${sheetName.replace(/'/g, "''")}'!$A$1:$${lastColumn}$${lastRow}</definedName></definedNames></workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`),
    "xl/styles.xml": strToU8(STYLES_XML),
    "xl/worksheets/sheet1.xml": strToU8(sheet),
  };
  return zipSync(files, { level: 6 });
}

// ---------------------------------------------------------------------------
// Reading

function decodeXml(value: string) {
  return value
    .replace(/_x([0-9A-Fa-f]{4})_/g, (_, code: string) => String.fromCharCode(parseInt(code, 16)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

/** The text of a <si> or <is> element: plain <t> or rich-text runs, without phonetic hints. */
function richText(xml: string) {
  const withoutPhonetic = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "");
  return [...withoutPhonetic.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g)].map((match) => decodeXml(match[1] || "")).join("");
}

function attribute(tag: string, name: string) {
  return new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
}

function resolvePath(base: string, target: string) {
  if (target.startsWith("/")) return target.slice(1);
  const parts = base.split("/").slice(0, -1);
  for (const part of target.split("/")) {
    if (part === "..") parts.pop();
    else if (part !== ".") parts.push(part);
  }
  return parts.join("/");
}

export class SheetReadError extends Error {}

/** The first sheet's cells: rows of values by column (text, numbers, or null). */
export function readFirstSheet(bytes: Uint8Array): CellValue[][] {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new SheetReadError("The schedule file isn't a readable .xlsx file.");
  }
  const text = (name: string) => (files[name] ? strFromU8(files[name]) : "");
  const workbook = text("xl/workbook.xml");
  if (!workbook) throw new SheetReadError("The schedule file has no workbook.");
  const firstSheetTag = /<sheet\b[^>]*>/.exec(workbook)?.[0] || "";
  const relationId = attribute(firstSheetTag, "r:id");
  const relations = text("xl/_rels/workbook.xml.rels");
  const relationTag = [...relations.matchAll(/<Relationship\b[^>]*>/g)].map((match) => match[0]).find((tag) => attribute(tag, "Id") === relationId);
  const sheetPath = relationTag ? resolvePath("xl/workbook.xml", attribute(relationTag, "Target") || "") : "xl/worksheets/sheet1.xml";
  const sheet = text(sheetPath);
  if (!sheet) throw new SheetReadError("The schedule file has no sheet.");
  const sharedStrings = [...text("xl/sharedStrings.xml").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((match) => richText(match[1]));

  const rows: CellValue[][] = [];
  const sheetData = /<sheetData>([\s\S]*?)<\/sheetData>/.exec(sheet)?.[1] || "";
  let nextRow = 1;
  for (const rowMatch of sheetData.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const rowNumber = Number(attribute(rowMatch[1], "r")) || nextRow;
    nextRow = rowNumber + 1;
    const cells: CellValue[] = [];
    let nextColumn = 0;
    for (const cellMatch of (rowMatch[2] || "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const reference = attribute(cellMatch[1], "r");
      const column = reference ? columnIndex(reference.replace(/\d+/g, "")) : nextColumn;
      nextColumn = column + 1;
      const type = attribute(cellMatch[1], "t");
      const inner = cellMatch[2] || "";
      const raw = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
      let value: CellValue = null;
      if (type === "s") value = raw === undefined ? null : sharedStrings[Number(raw)] ?? null;
      else if (type === "inlineStr") value = richText(/<is>([\s\S]*?)<\/is>/.exec(inner)?.[1] || "");
      else if (type === "str" || type === "e") value = raw === undefined ? null : decodeXml(raw);
      else if (type === "b") value = raw === "1" ? "TRUE" : "FALSE";
      else if (raw !== undefined) value = Number.isFinite(Number(raw)) ? Number(raw) : decodeXml(raw);
      cells[column] = value === "" ? null : value;
    }
    rows[rowNumber - 1] = cells;
  }
  return Array.from({ length: rows.length }, (_, index) => rows[index] || []);
}
