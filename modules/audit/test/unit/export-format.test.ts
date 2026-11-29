// The export's file formats written batch by batch (ADR-0021 §3): CSV with a BOM, one header, `\r\n` between batches
// and formula-looking fields (full-width signs included) prefixed with `'`; JSON as one array across batches.
import Papa from "papaparse";
import { expect, test } from "vitest";
import { CSV_COLUMNS, exportWriter } from "../../application/export-format.ts";
import type { AuditRecordView } from "../../application/records.ts";

function record(id: string, name: string): AuditRecordView {
  return {
    id,
    occurred_at: "2026-11-29T00:00:00.000Z",
    action: "ITEM_CREATE",
    object: { kind: "ITEM", id: `item-${id}`, name },
    source: "CLI",
    request_id: "req",
    job_id: null,
    changes: [{ path: "/name", before: null, after: name }],
  };
}

function write(format: "CSV" | "JSON", batches: AuditRecordView[][]): string {
  const writer = exportWriter(format);
  return writer.open() + batches.map((b, i) => writer.batch(b, i === 0)).join("") + writer.close();
}

test("CSV: BOM, one header row, batches joined by CRLF, the same as one unparse of everything", () => {
  const text = write("CSV", [[record("1", "a"), record("2", "b")], [record("3", "c")]]);
  expect(text.startsWith("﻿")).toBe(true);
  const lines = text.slice(1).split("\r\n");
  expect(lines[0]).toBe(CSV_COLUMNS.join(","));
  expect(lines).toHaveLength(4);
  const parsed = Papa.parse<Record<string, string>>(text.slice(1), { header: true });
  expect(parsed.errors).toEqual([]);
  expect(parsed.data.map((r) => r.id)).toEqual(["1", "2", "3"]);
  expect(parsed.data[0]?.job_id).toBe("");
  expect(JSON.parse(parsed.data[2]?.changes ?? "")).toEqual([{ path: "/name", before: null, after: "c" }]);
});

test("CSV without records is the BOM and the header", () => {
  expect(write("CSV", [])).toBe(`﻿${CSV_COLUMNS.join(",")}`);
});

test("CSV injection: fields starting with = + - @ tab CR or their full-width forms get a leading quote", () => {
  const names = ["=SUM(A1)", "+1", "-1", "@x", "\tx", "\rx", "＝1", "＋1", "－1", "＠x", "plain"];
  const text = write("CSV", [names.map((n, i) => record(String(i), n))]);
  const parsed = Papa.parse<Record<string, string>>(text.slice(1), { header: true });
  expect(parsed.data.map((r) => r.object_name)).toEqual([...names.slice(0, -1).map((n) => `'${n}`), "plain"]);
});

test("JSON: one array across batches", () => {
  const text = write("JSON", [[record("1", "a")], [record("2", "b"), record("3", "c")]]);
  expect((JSON.parse(text) as AuditRecordView[]).map((r) => r.id)).toEqual(["1", "2", "3"]);
  expect(JSON.parse(write("JSON", []))).toEqual([]);
});
