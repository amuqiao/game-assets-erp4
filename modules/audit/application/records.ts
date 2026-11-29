// U1 (ADR-0021 §3): the records of a game (or of the platform, `scope = PLATFORM`) matching the filters, one page in
// (occurred_at, id) order, each with its `changes[]` computed on read.
import {
  type AuditRecordFilter,
  type AuditRecordRow,
  listAuditRecords,
  type Page,
  pageResult,
  type Tx,
} from "@erp4/platform";
import { type AuditChange, auditChanges } from "../domain/changes.ts";

/** A record as U1 and U2 answer it (the contract's `AuditRecord`). */
export interface AuditRecordView {
  readonly id: string;
  readonly occurred_at: string;
  readonly action: AuditRecordRow["action"];
  readonly object: AuditRecordRow["object"];
  readonly source: AuditRecordRow["source"];
  readonly request_id: string;
  readonly job_id: string | null;
  readonly changes: AuditChange[];
}

export function recordView(row: AuditRecordRow): AuditRecordView {
  return {
    id: row.id,
    occurred_at: row.occurred_at.toISOString(),
    action: row.action,
    object: row.object,
    source: row.source,
    request_id: row.request_id,
    job_id: row.job_id,
    changes: auditChanges(row.before, row.after),
  };
}

export interface RecordsQuery {
  readonly filter: AuditRecordFilter;
  readonly order: "occurred_at" | "-occurred_at";
  readonly page: number;
  readonly page_size: number;
}

export async function listRecords(tx: Tx, query: RecordsQuery): Promise<Page<AuditRecordView>> {
  const { rows, total } = await listAuditRecords(tx, query.filter, query.order, {
    offset: (query.page - 1) * query.page_size,
    limit: query.page_size,
  });
  return pageResult(rows.map(recordView), total, query);
}
