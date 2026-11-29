// Operation log fixtures (ADR-0037 §1): records of one request in every shape the page shows — a creation (no before),
// an edit with field changes (a list changed as a whole), a write by a Job, a platform record — and one object's
// records as a detail's 「操作记录」 section lists them. Checked against the
// contract with `satisfies`.
import type { components } from "@erp4/api-types";
import { page } from "./fixtures.ts";
import { jobId } from "./job-fixtures.ts";
import { scheduleId } from "./schedule-fixtures.ts";

type Schemas = components["schemas"];
type AuditRecord = Schemas["AuditRecord"];

export const auditId = (n: number) => `01a22570-0000-7000-8000-${String(n).padStart(12, "0")}`;
export const REQUEST = "5f0c7a1e-2b9d-4c11-9e55-a1b2c3d4e5f6";

export const auditRecord = (n: number, extra: Partial<AuditRecord> = {}): AuditRecord => ({
  id: auditId(n),
  occurred_at: new Date(Date.UTC(2026, 10, 29, 8, 0, 0) - n * 60_000).toISOString(),
  action: "JOB_SUBMIT",
  object: { kind: "JOB", id: jobId(n), name: "抽卡" },
  source: "WORKBENCH",
  request_id: REQUEST,
  job_id: null,
  changes: [],
  ...extra,
});

export const SCHEDULE_UPDATE = auditRecord(1, {
  action: "SCHEDULE_UPDATE",
  object: { kind: "SCHEDULE", id: scheduleId(1), name: "每日抽卡" },
  changes: [
    { path: "/name", before: "抽卡", after: "每日抽卡" },
    { path: "/rule/cron", before: "0 9 * * *", after: "30 8 * * 1,3,5" },
    { path: "/job/params/elements", before: ["fire"], after: ["fire", "water"] },
    { path: "/paused", before: true, after: false },
    { path: "/condition", before: null, after: { kind: "ITEMS_STOCK_BELOW", threshold: 10 } },
  ],
});

export const ITEM_CREATE = auditRecord(2, {
  action: "ITEM_CREATE",
  object: { kind: "ITEM", id: "01a22530-0000-7000-8000-000000000001", name: "fire-21-1" },
  source: "JOB",
  job_id: jobId(1),
  changes: [{ path: "/title", before: null, after: "fire-21-1" }],
});

export const JOB_SUBMIT = auditRecord(3);

export const AUDIT_PAGE = {
  ...page([SCHEDULE_UPDATE, ITEM_CREATE, JOB_SUBMIT]),
  page_size: 50,
} satisfies Schemas["AuditRecordPage"];

export const PLATFORM_RECORD = auditRecord(4, {
  action: "ITEM_PURGE",
  object: { kind: "ITEM", id: "01a22530-0000-7000-8000-000000000009", name: "原件回收" },
  source: "STARTUP",
  request_id: "startup:retention",
});

/** A long page for the layout check: long names and many changes. */
export const MANY_AUDIT_RECORDS = {
  items: Array.from({ length: 50 }, (_, n) =>
    auditRecord(n + 10, {
      action: n % 3 === 0 ? "ALBUM_SET_CELLS" : n % 3 === 1 ? "SCHEDULE_UPDATE" : "ITEM_CREATE",
      object: {
        kind: n % 3 === 0 ? "ALBUM" : n % 3 === 1 ? "SCHEDULE" : "ITEM",
        id: auditId(n + 100),
        name: n === 0 ? "一本名字相当长的册用来检查对象这一列会不会把表格撑出横向滚动条的情形" : `对象 ${n}`,
      },
      source: n % 2 === 0 ? "WORKBENCH" : "JOB",
      job_id: n % 2 === 0 ? null : jobId(n),
      changes: SCHEDULE_UPDATE.changes,
    }),
  ),
  total: 120,
  page: 1,
  page_size: 50,
} satisfies Schemas["AuditRecordPage"];

export const FOREVER = { retention_days: null } satisfies Schemas["AuditSettings"];

/** Audit records of one object, as a detail's 「操作记录」 section lists them. */
export const auditRecords = (kind: Schemas["ObjectKind"], id: string, name: string) =>
  page([
    auditRecord(5, {
      occurred_at: "2026-11-29T03:00:00.000Z",
      action: kind === "ITEM" ? "ITEM_CREATE" : kind === "JOB" ? "JOB_SUBMIT" : "SCHEDULE_UPDATE",
      object: { kind, id, name },
      request_id: "req-2",
      changes: [{ path: "/name", before: "旧名", after: name }],
    }),
  ]) satisfies Schemas["AuditRecordPage"];
