// The query functions over `audit.records` (ADR-0021 §1, §3–§4; agent 裁决，M5): the table stays the platform's, so the
// audit module (U1–U4, retention) reads and deletes records only through these. The table's `created_at` is the
// record's `occurred_at`; every order is (occurred_at, id) in one direction.
import { and, asc, desc, eq, inArray, isNull, lt, type SQL, sql } from "drizzle-orm";
import { connOf } from "../connection/index.ts";
import type { Tx } from "../db/tx.ts";
import type { AuditAction, ObjectKind, RequestSource } from "../shared/enums.ts";
import { auditRecords } from "./table.ts";

/** Which records: one game's (`game_id`) or the platform's (`null`: written without a game, `scope = PLATFORM`). */
export interface AuditRecordFilter {
  readonly game_id: string | null;
  /** Inclusive. */
  readonly occurred_at_from?: Date;
  /** Exclusive. */
  readonly occurred_at_to?: Date;
  readonly object_kinds?: readonly ObjectKind[];
  readonly object_id?: string;
  readonly actions?: readonly AuditAction[];
  readonly sources?: readonly RequestSource[];
  readonly request_id?: string;
  readonly job_id?: string;
}

export interface AuditRecordRow {
  readonly id: string;
  readonly game_id: string | null;
  readonly occurred_at: Date;
  readonly action: AuditAction;
  readonly object: { readonly kind: ObjectKind; readonly id: string; readonly name: string };
  readonly source: RequestSource;
  readonly request_id: string;
  readonly job_id: string | null;
  readonly before: Readonly<Record<string, unknown>> | null;
  readonly after: Readonly<Record<string, unknown>> | null;
}

/** Newest first (`-occurred_at`) or oldest first; ties by id in the same direction. */
export type AuditRecordOrder = "occurred_at" | "-occurred_at";

const db = (tx: Tx) => connOf(tx).db;

function whereOf(filter: AuditRecordFilter): SQL | undefined {
  const where = [
    filter.game_id === null ? isNull(auditRecords.game_id) : eq(auditRecords.game_id, filter.game_id),
    filter.occurred_at_from === undefined ? undefined : sql`${auditRecords.created_at} >= ${filter.occurred_at_from}`,
    filter.occurred_at_to === undefined ? undefined : lt(auditRecords.created_at, filter.occurred_at_to),
    filter.object_kinds === undefined ? undefined : inArray(auditRecords.object_kind, [...filter.object_kinds]),
    filter.object_id === undefined ? undefined : eq(auditRecords.object_id, filter.object_id),
    filter.actions === undefined ? undefined : inArray(auditRecords.action, [...filter.actions]),
    filter.sources === undefined ? undefined : inArray(auditRecords.source, [...filter.sources]),
    filter.request_id === undefined ? undefined : eq(auditRecords.request_id, filter.request_id),
    // Compared as text: a malformed id matches nothing instead of failing the uuid cast.
    filter.job_id === undefined ? undefined : sql`${auditRecords.job_id}::text = ${filter.job_id}`,
  ];
  return and(...where.filter((w) => w !== undefined));
}

type Row = typeof auditRecords.$inferSelect;

function rowOf(r: Row): AuditRecordRow {
  return {
    id: r.id,
    game_id: r.game_id,
    occurred_at: r.created_at,
    action: r.action as AuditAction,
    object: { kind: r.object_kind as ObjectKind, id: r.object_id, name: r.object_name },
    source: r.source as RequestSource,
    request_id: r.request_id,
    job_id: r.job_id,
    before: r.before as AuditRecordRow["before"],
    after: r.after as AuditRecordRow["after"],
  };
}

/** One page of matching records and how many match in all. */
export async function listAuditRecords(
  tx: Tx,
  filter: AuditRecordFilter,
  order: AuditRecordOrder,
  page: { readonly offset: number; readonly limit: number },
): Promise<{ readonly rows: AuditRecordRow[]; readonly total: number }> {
  const where = whereOf(filter);
  const by = order === "occurred_at" ? asc : desc;
  const rows = await db(tx)
    .select()
    .from(auditRecords)
    .where(where)
    .orderBy(by(auditRecords.created_at), by(auditRecords.id))
    .offset(page.offset)
    .limit(page.limit);
  return { rows: rows.map(rowOf), total: await countAuditRecords(tx, filter) };
}

export async function countAuditRecords(tx: Tx, filter: AuditRecordFilter): Promise<number> {
  const [counted] = await db(tx).select({ n: sql<number>`count(*)::int` }).from(auditRecords).where(whereOf(filter));
  return counted?.n ?? 0;
}

/**
 * The next `limit` matching records after the record `afterId` (from the first without one), oldest first: keyset
 * batches. The cursor's time is read back from its row (microseconds; a JS Date would round them away), so the caller
 * runs the batches in one snapshot (records are append only, the cursor row stays).
 */
export async function auditRecordsAfter(
  tx: Tx,
  filter: AuditRecordFilter,
  afterId: string | null,
  limit: number,
): Promise<AuditRecordRow[]> {
  const after =
    afterId === null
      ? undefined
      : sql`(${auditRecords.created_at}, ${auditRecords.id}) >
          ((SELECT c.created_at FROM audit.records c WHERE c.id = ${afterId}::uuid), ${afterId}::uuid)`;
  const rows = await db(tx)
    .select()
    .from(auditRecords)
    .where(and(whereOf(filter), after))
    .orderBy(asc(auditRecords.created_at), asc(auditRecords.id))
    .limit(limit);
  return rows.map(rowOf);
}

/**
 * Deletes at most `limit` records of the game that occurred before `cutoff`, oldest first; returns how many went.
 * Platform records (no game) are never matched: a game id is required.
 */
export async function deleteAuditRecordsBefore(tx: Tx, gameId: string, cutoff: Date, limit: number): Promise<number> {
  const result = await db(tx).execute(sql`
    DELETE FROM ${auditRecords} WHERE ${auditRecords.id} IN (
      SELECT ${auditRecords.id} FROM ${auditRecords}
      WHERE ${auditRecords.game_id} = ${gameId} AND ${auditRecords.created_at} < ${cutoff}
      ORDER BY ${auditRecords.created_at}, ${auditRecords.id}
      LIMIT ${limit}
    )`);
  return result.rowCount ?? 0;
}
