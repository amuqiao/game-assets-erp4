// CSV made in the browser (ADR-0010 导出判据: the item library's attribute sheet). Every cell is guarded against
// formula injection (OWASP "CSV Injection"): a text starting with `=`, `+`, `-`, `@`, a tab or a carriage return gets a
// leading apostrophe, so a spreadsheet shows it as text instead of evaluating it. Numbers are written as numbers.
// Cells with a comma, a quote or a line break are quoted (RFC 4180); rows end with CRLF; a BOM lets Excel read UTF-8.

const FORMULA_START = /^[=+\-@\t\r]/;

export type CsvValue = string | number | boolean | null;

/** One cell: numbers as they are, text guarded and quoted when needed, null empty. */
export function csvCell(value: CsvValue): string {
  if (value === null) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  const text = typeof value === "boolean" ? (value ? "是" : "否") : FORMULA_START.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** A whole sheet: header row first. */
export const toCsv = (rows: readonly (readonly CsvValue[])[]): string =>
  `﻿${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;

/** Hands the browser a file to save. */
export function downloadText(text: string, fileName: string, mediaType: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: mediaType }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}
