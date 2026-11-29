// The export's file formats (ADR-0021 §3; M5 调研), written batch by batch:
// - CSV: papaparse `unparse` per batch — the first with the header row, then `header: false` with `\r\n` between
//   batches; a UTF-8 BOM first (spreadsheet apps read the file as UTF-8). Fields starting like a formula, full-width
//   signs included, get a leading `'` (`escapeFormulae`, CSV injection). `changes` is one JSON text cell.
// - JSON: one array, records separated by commas across batches.
import Papa from "papaparse";
import type { AuditExportFormat } from "../contract/schemas.ts";
import type { AuditRecordView } from "./records.ts";

/** OWASP CSV injection leading characters plus their full-width forms. */
export const FORMULA_START = /^[=+\-@\t\r＝＋－＠]/;

export const CSV_COLUMNS = [
  "id",
  "occurred_at",
  "action",
  "object_kind",
  "object_id",
  "object_name",
  "source",
  "request_id",
  "job_id",
  "changes",
] as const;

export const MEDIA_TYPES: Record<AuditExportFormat, string> = {
  CSV: "text/csv; charset=utf-8",
  JSON: "application/json; charset=utf-8",
};

const BOM = "﻿";

function csvRow(r: AuditRecordView): unknown[] {
  return [
    r.id,
    r.occurred_at,
    r.action,
    r.object.kind,
    r.object.id,
    r.object.name,
    r.source,
    r.request_id,
    r.job_id,
    JSON.stringify(r.changes),
  ];
}

/** Writes one format: the opening (before any batch), each batch in order, the closing. Stateful: one per file. */
export interface ExportWriter {
  open(): string;
  batch(records: readonly AuditRecordView[], first: boolean): string;
  close(): string;
}

export function exportWriter(format: AuditExportFormat): ExportWriter {
  if (format === "CSV") {
    const unparse = (records: readonly AuditRecordView[], header: boolean) =>
      Papa.unparse(
        { fields: [...CSV_COLUMNS], data: records.map(csvRow) },
        { header, newline: "\r\n", escapeFormulae: FORMULA_START },
      );
    let headed = false;
    return {
      open: () => BOM,
      batch: (records) => {
        if (records.length === 0) return "";
        const text = headed ? `\r\n${unparse(records, false)}` : unparse(records, true);
        headed = true;
        return text;
      },
      // Without any record the file is the header row alone.
      close: () => (headed ? "" : CSV_COLUMNS.join(",")),
    };
  }
  return {
    open: () => "[",
    batch: (records, first) =>
      records.length === 0 ? "" : (first ? "" : ",") + records.map((r) => JSON.stringify(r)).join(","),
    close: () => "]",
  };
}
