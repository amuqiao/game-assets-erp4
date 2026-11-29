// CSV made in the browser (ADR-0010 导出判据: the item library's attribute sheet), written by PapaParse's `unparse`
// (ADR-0004 「M3 依赖」). Every text cell is guarded against formula injection (OWASP "CSV Injection") by its
// `escapeFormulae`: a text starting with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading apostrophe and is
// quoted, so a spreadsheet shows it as text instead of evaluating it. Numbers are written as numbers (PapaParse never
// escapes them). Cells with a comma, a quote, a line break or an edge space are quoted (RFC 4180); rows end with CRLF;
// a BOM lets Excel read UTF-8.
import Papa from "papaparse";

/**
 * PapaParse's own pattern for `escapeFormulae: true` is `/^[=+\-@\t\r].*$/` (5.7.1): without the `s` flag `.` stops at a
 * line break, so `=1+2\n3` would not match and would be written unescaped. Only the first character matters.
 */
const FORMULA_START = /^[=+\-@\t\r]/;

const BOM = "﻿";
const NEWLINE = "\r\n";

export type CsvValue = string | number | boolean | null;

/** What PapaParse writes for a cell: booleans as words, non-finite numbers empty (it would write `NaN`). */
const prepared = (value: CsvValue): string | number | null =>
  typeof value === "boolean"
    ? value
      ? "是"
      : "否"
    : typeof value === "number" && !Number.isFinite(value)
      ? null
      : value;

const unparse = (rows: readonly (readonly CsvValue[])[]): string =>
  Papa.unparse(
    rows.map((row) => row.map(prepared)),
    { escapeFormulae: FORMULA_START, newline: NEWLINE },
  );

/** One cell: numbers as they are, text guarded and quoted when needed, null empty. */
export const csvCell = (value: CsvValue): string => unparse([[value]]);

/** A whole sheet: header row first. */
export const toCsv = (rows: readonly (readonly CsvValue[])[]): string => `${BOM}${unparse(rows)}${NEWLINE}`;

/** Hands the browser a file to save. */
export const downloadText = (text: string, fileName: string, mediaType: string): void =>
  downloadBlob(new Blob([text], { type: mediaType }), fileName);

/** Hands the browser a file it already holds (a fetched export) to save. */
export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}
