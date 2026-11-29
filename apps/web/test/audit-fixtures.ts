// Audit-record fixtures (ADR-0037 §1): one record of an object, as a detail's 「操作记录」 section lists it. Checked
// against the contract with `satisfies`.
import type { components } from "@erp4/api-types";
import { page } from "./fixtures.ts";

type Schemas = components["schemas"];

/** Audit records of one object. */
export const auditRecords = (kind: Schemas["ObjectKind"], id: string, name: string) =>
  page([
    {
      id: "01a22560-0000-7000-8000-000000000002",
      occurred_at: "2026-11-29T03:00:00.000Z",
      action: kind === "ITEM" ? "ITEM_CREATE" : kind === "JOB" ? "JOB_SUBMIT" : "SCHEDULE_UPDATE",
      object: { kind, id, name },
      source: "WORKBENCH",
      request_id: "req-2",
      job_id: null,
      changes: [{ path: "/name", before: "旧名", after: name }],
    },
  ]) satisfies Schemas["AuditRecordPage"];
