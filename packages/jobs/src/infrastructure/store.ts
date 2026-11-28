// SQL of the engine (ADR-0016): every function takes the caller's `Tx`. State writes are conditional on
// (attempt, state) so a late writer changes nothing (ADR-0014 §5); locks are taken in tree order (depth, then id) so
// cancel, child submission and result writes cannot dead-lock or miss each other (ADR-0015 §1, §6).
import type { Tx } from "@erp4/platform";
import { connOf } from "@erp4/platform/connection";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { Cost, InputRef, Micros, OutputRef } from "../contract/define.ts";
import type { JobState } from "../contract/enums.ts";
import { sumCosts } from "../domain/cost.ts";
import type { FailureRecord } from "../domain/failure.ts";
import { attempts, jobInputs, jobOutputs, jobs, workers } from "./tables.ts";

export interface Basis {
  readonly fingerprint: string;
  readonly [key: string]: unknown;
}

export interface Progress {
  readonly done: number;
  readonly failed: number;
  readonly total: number;
}

export interface JobRow {
  readonly id: string;
  readonly game_id: string | null;
  readonly type: string;
  readonly state: JobState;
  readonly parent_job_id: string | null;
  readonly root_job_id: string;
  readonly call_key: string | null;
  readonly required: boolean;
  readonly idempotency_key: string | null;
  readonly params: unknown;
  readonly params_hash: string;
  readonly basis: Basis;
  readonly target_kind: string | null;
  readonly target_id: string | null;
  readonly target_action: string | null;
  readonly priority: number;
  readonly handled: boolean;
  readonly source: string;
  readonly source_ref_kind: string | null;
  readonly source_ref_id: string | null;
  readonly request_id: string;
  readonly current_attempt: number;
  readonly result: unknown;
  readonly failure: FailureRecord | null;
  readonly progress: Progress | null;
  readonly created_at: Date;
  readonly started_at: Date | null;
  readonly finished_at: Date | null;
}

export interface AttemptRow {
  readonly id: string;
  readonly job_id: string;
  readonly attempt: number;
  readonly state: JobState;
  readonly parent_attempt: number | null;
  readonly deadline: Date | null;
  readonly auto_retries: number;
  readonly cost: Cost | null;
  readonly failure: FailureRecord | null;
  readonly created_at: Date;
  readonly started_at: Date | null;
  readonly finished_at: Date | null;
}

export type NewJob = Omit<
  JobRow,
  "result" | "failure" | "progress" | "created_at" | "started_at" | "finished_at" | "handled"
> & {
  readonly created_at: Date;
};

export interface NewAttempt {
  readonly id: string;
  readonly job_id: string;
  readonly attempt: number;
  readonly parent_attempt: number | null;
  readonly deadline: Date | null;
  readonly created_at: Date;
}

const db = (tx: Tx) => connOf(tx).db;
const asJob = (row: typeof jobs.$inferSelect) => row as unknown as JobRow;
const asAttempt = (row: typeof attempts.$inferSelect) => row as unknown as AttemptRow;
const ACTIVE: JobState[] = ["QUEUED", "RUNNING"];

export async function insertJob(tx: Tx, job: NewJob): Promise<void> {
  await db(tx)
    .insert(jobs)
    .values({ ...job, state: "QUEUED" });
}

export async function insertAttempt(tx: Tx, attempt: NewAttempt): Promise<void> {
  await db(tx)
    .insert(attempts)
    .values({ ...attempt, state: "QUEUED" });
}

export async function insertInputs(tx: Tx, jobId: string, inputs: readonly InputRef[]): Promise<void> {
  if (inputs.length === 0) return;
  await db(tx)
    .insert(jobInputs)
    .values(inputs.map((i) => ({ job_id: jobId, role: i.role, ref_kind: i.ref_kind, ref_id: i.ref_id })));
}

export async function insertOutputs(tx: Tx, jobId: string, outputs: readonly OutputRef[]): Promise<void> {
  if (outputs.length === 0) return;
  await db(tx)
    .insert(jobOutputs)
    .values(outputs.map((o) => ({ job_id: jobId, ref_kind: o.ref_kind, ref_id: o.ref_id })))
    .onConflictDoNothing();
}

export async function readJob(tx: Tx, id: string): Promise<JobRow | undefined> {
  const [row] = await db(tx).select().from(jobs).where(eq(jobs.id, id));
  return row === undefined ? undefined : asJob(row);
}

export async function findByIdempotencyKey(tx: Tx, gameId: string | null, key: string): Promise<JobRow | undefined> {
  const [row] = await db(tx)
    .select()
    .from(jobs)
    .where(and(sql`coalesce(${jobs.game_id}, '') = ${gameId ?? ""}`, eq(jobs.idempotency_key, key)));
  return row === undefined ? undefined : asJob(row);
}

export async function findChild(tx: Tx, parentId: string, callKey: string): Promise<JobRow | undefined> {
  const [row] = await db(tx)
    .select()
    .from(jobs)
    .where(and(eq(jobs.parent_job_id, parentId), eq(jobs.call_key, callKey)));
  return row === undefined ? undefined : asJob(row);
}

export async function readAttempt(tx: Tx, jobId: string, attempt: number): Promise<AttemptRow | undefined> {
  const [row] = await db(tx)
    .select()
    .from(attempts)
    .where(and(eq(attempts.job_id, jobId), eq(attempts.attempt, attempt)));
  return row === undefined ? undefined : asAttempt(row);
}

export async function readAttemptById(tx: Tx, id: string): Promise<AttemptRow | undefined> {
  const [row] = await db(tx).select().from(attempts).where(eq(attempts.id, id));
  return row === undefined ? undefined : asAttempt(row);
}

/** Every node of a tree, without locks, in tree order. */
export async function readTree(tx: Tx, rootId: string): Promise<JobRow[]> {
  const rows = await db(tx).select().from(jobs).where(eq(jobs.root_job_id, rootId)).orderBy(asc(jobs.created_at));
  return sortTree(rows.map(asJob));
}

/** Every attempt of every node of a tree. */
export async function readTreeAttempts(
  tx: Tx,
  rootId: string,
): Promise<(AttemptRow & { parent_job_id: string | null })[]> {
  const rows = await db(tx)
    .select({ attempt: attempts, parent_job_id: jobs.parent_job_id })
    .from(attempts)
    .innerJoin(jobs, eq(jobs.id, attempts.job_id))
    .where(eq(jobs.root_job_id, rootId))
    .orderBy(asc(attempts.job_id), asc(attempts.attempt));
  return rows.map((r) => ({ ...asAttempt(r.attempt), parent_job_id: r.parent_job_id }));
}

export async function readAttempts(tx: Tx, jobId: string): Promise<AttemptRow[]> {
  const rows = await db(tx).select().from(attempts).where(eq(attempts.job_id, jobId)).orderBy(asc(attempts.attempt));
  return rows.map(asAttempt);
}

/** Parents before children (depth first by level), ties by id: the one lock order every writer uses. */
function sortTree(rows: readonly JobRow[]): JobRow[] {
  const depth = new Map<string, number>();
  const byId = new Map(rows.map((r) => [r.id, r]));
  const depthOf = (row: JobRow): number => {
    const known = depth.get(row.id);
    if (known !== undefined) return known;
    const parent = row.parent_job_id === null ? undefined : byId.get(row.parent_job_id);
    const d = parent === undefined ? 0 : depthOf(parent) + 1;
    depth.set(row.id, d);
    return d;
  };
  return [...rows].sort((a, b) => depthOf(a) - depthOf(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Locks these Jobs in the order given (callers pass tree order). */
export async function lockJobs(tx: Tx, ids: readonly string[]): Promise<JobRow[]> {
  if (ids.length === 0) return [];
  const rows = await db(tx)
    .select()
    .from(jobs)
    .where(inArray(jobs.id, [...ids]))
    .orderBy(
      sql`array_position(ARRAY[${sql.join(
        ids.map((id) => sql`${id}`),
        sql`, `,
      )}]::uuid[], ${jobs.id})`,
    )
    .for("update");
  return rows.map(asJob);
}

/** The ids of the path root → … → `jobId`. Parents never change, so a path read before locking is the path locked. */
async function pathIds(tx: Tx, jobId: string): Promise<string[]> {
  const chain = await db(tx).execute<{ id: string }>(sql`
    WITH RECURSIVE path(id, parent_job_id, depth) AS (
      SELECT id, parent_job_id, 0 FROM jobs.jobs WHERE id = ${jobId}
      UNION ALL
      SELECT j.id, j.parent_job_id, p.depth + 1 FROM jobs.jobs j JOIN path p ON j.id = p.parent_job_id
    )
    SELECT id FROM path ORDER BY depth DESC`);
  return chain.rows.map((r) => r.id);
}

/** Locks the path root → … → `jobId` in tree order and returns it in that order. */
export async function lockPath(tx: Tx, jobId: string): Promise<JobRow[]> {
  return lockJobs(tx, await pathIds(tx, jobId));
}

/** The path root → … → `jobId`, without locks. */
export async function readPath(tx: Tx, jobId: string): Promise<JobRow[]> {
  const ids = await pathIds(tx, jobId);
  const rows = await db(tx).select().from(jobs).where(inArray(jobs.id, ids));
  const byId = new Map(rows.map((r) => [r.id, asJob(r)]));
  return ids.map((id) => byId.get(id) as JobRow);
}

/**
 * Locks a whole tree in tree order. Children submitted while it waited for a lock are picked up by reading again: they
 * hang below nodes already locked, so once nothing new appears no one can add more (submission locks the parent).
 */
export async function lockTree(tx: Tx, rootId: string): Promise<JobRow[]> {
  const locked = new Map<string, JobRow>();
  for (;;) {
    const ids = (await readTree(tx, rootId)).map((r) => r.id).filter((id) => !locked.has(id));
    if (ids.length === 0) break;
    for (const row of await lockJobs(tx, ids)) locked.set(row.id, row);
  }
  return sortTree([...locked.values()]);
}

/** QUEUED → RUNNING for `attempt` (a replay finds RUNNING and keeps it); resets `handled` (ADR-0014 §5). */
export async function markRunning(tx: Tx, jobId: string, attempt: number, now: Date): Promise<boolean> {
  const updated = await db(tx)
    .update(attempts)
    .set({ state: "RUNNING", started_at: sql`coalesce(${attempts.started_at}, ${now})` })
    .where(and(eq(attempts.job_id, jobId), eq(attempts.attempt, attempt), inArray(attempts.state, ACTIVE)))
    .returning({ id: attempts.id });
  if (updated.length === 0) return false;
  await db(tx)
    .update(jobs)
    .set({ state: "RUNNING", handled: false, started_at: sql`coalesce(${jobs.started_at}, ${now})` })
    .where(and(eq(jobs.id, jobId), eq(jobs.current_attempt, attempt)));
  return true;
}

export interface Finish {
  readonly state: "SUCCEEDED" | "FAILED" | "CANCELED";
  readonly now: Date;
  readonly result?: unknown;
  readonly failure?: FailureRecord;
}

/** Ends `attempt` of a Job if it is still its current, unfinished attempt; false when someone ended it first. */
export async function finishAttempt(tx: Tx, jobId: string, attempt: number, finish: Finish): Promise<boolean> {
  const updated = await db(tx)
    .update(attempts)
    .set({ state: finish.state, failure: finish.failure ?? null, finished_at: finish.now })
    .where(and(eq(attempts.job_id, jobId), eq(attempts.attempt, attempt), inArray(attempts.state, ACTIVE)))
    .returning({ id: attempts.id });
  if (updated.length === 0) return false;
  const jobUpdate = await db(tx)
    .update(jobs)
    .set({
      state: finish.state,
      result: finish.result ?? null,
      failure: finish.failure ?? null,
      finished_at: finish.now,
      // A new attempt that succeeds after a failure marks the Job handled (ADR-0014 §5).
      ...(finish.state === "SUCCEEDED" && attempt > 1 ? { handled: true } : {}),
    })
    .where(and(eq(jobs.id, jobId), eq(jobs.current_attempt, attempt), inArray(jobs.state, ACTIVE)))
    .returning({ id: jobs.id });
  if (jobUpdate.length === 0) throw new Error(`Job ${jobId} copy disagrees with its attempt ${attempt}`);
  return true;
}

/**
 * Opens attempt `next` of a Job that ended (manual retry of a root, reopening a failed child): conditional on the
 * attempt and state it ended in, so a double click opens one attempt.
 */
export async function reopen(
  tx: Tx,
  jobId: string,
  from: { readonly attempt: number; readonly states: readonly JobState[] },
  next: NewAttempt,
): Promise<boolean> {
  const updated = await db(tx)
    .update(jobs)
    .set({
      state: "QUEUED",
      current_attempt: next.attempt,
      result: null,
      failure: null,
      progress: null,
      finished_at: null,
    })
    .where(and(eq(jobs.id, jobId), eq(jobs.current_attempt, from.attempt), inArray(jobs.state, [...from.states])))
    .returning({ id: jobs.id });
  if (updated.length === 0) return false;
  await insertAttempt(tx, next);
  return true;
}

export async function setAutoRetries(tx: Tx, attemptId: string, count: number): Promise<void> {
  await db(tx).update(attempts).set({ auto_retries: count }).where(eq(attempts.id, attemptId));
}

/** Marks an attempt's spending unknown (PENDING), keeping what it recorded so far. */
export async function markCostPending(tx: Tx, attemptId: string): Promise<void> {
  const updated = await db(tx)
    .update(attempts)
    .set({ cost: sql`jsonb_build_object('status', 'PENDING', 'micros', coalesce(${attempts.cost} -> 'micros', '{}'))` })
    .where(eq(attempts.id, attemptId))
    .returning({ id: attempts.id });
  if (updated.length === 0) throw new Error(`Attempt ${attemptId} does not exist`);
}

/**
 * Adds spending to an attempt once per `key` (`<execution>:<n>`): a leaf step that crashed and runs again records the
 * same keys in the same order, so nothing is counted twice. False when the key was already recorded.
 */
export async function addAttemptCost(tx: Tx, attemptId: string, key: string, micros: Micros): Promise<boolean> {
  const [row] = await db(tx)
    .select({ cost: attempts.cost, cost_keys: attempts.cost_keys })
    .from(attempts)
    .where(eq(attempts.id, attemptId))
    .for("update");
  if (row === undefined) throw new Error(`Attempt ${attemptId} does not exist`);
  if (row.cost_keys.includes(key)) return false;
  const cost = sumCosts([row.cost as Cost | null, { status: "CONFIRMED", micros }]);
  await db(tx)
    .update(attempts)
    .set({ cost, cost_keys: [...row.cost_keys, key] })
    .where(eq(attempts.id, attemptId));
  return true;
}

export async function setProgress(tx: Tx, jobId: string, attempt: number, progress: Progress): Promise<void> {
  await db(tx)
    .update(jobs)
    .set({ progress })
    .where(and(eq(jobs.id, jobId), eq(jobs.current_attempt, attempt), inArray(jobs.state, ACTIVE)));
}

export async function setHandled(tx: Tx, jobId: string, handled: boolean): Promise<void> {
  await db(tx).update(jobs).set({ handled }).where(eq(jobs.id, jobId));
}

/** Attempts the copy shows as unfinished (current attempts of QUEUED or RUNNING Jobs). */
export async function activeAttempts(tx: Tx): Promise<AttemptRow[]> {
  const rows = await db(tx).select().from(attempts).where(inArray(attempts.state, ACTIVE));
  return rows.map(asAttempt);
}

export async function attemptsByIds(tx: Tx, ids: readonly string[]): Promise<AttemptRow[]> {
  if (ids.length === 0) return [];
  const rows = await db(tx)
    .select()
    .from(attempts)
    .where(inArray(attempts.id, [...ids]));
  return rows.map(asAttempt);
}

export async function countOutputs(tx: Tx, jobId: string): Promise<{ count: number; first: OutputRef | null }> {
  const rows = await db(tx)
    .select({ ref_kind: jobOutputs.ref_kind, ref_id: jobOutputs.ref_id })
    .from(jobOutputs)
    .where(eq(jobOutputs.job_id, jobId))
    .orderBy(asc(jobOutputs.ref_kind), asc(jobOutputs.ref_id));
  return { count: rows.length, first: rows[0] ?? null };
}

export async function readInputs(tx: Tx, jobId: string): Promise<InputRef[]> {
  const rows = await db(tx).select().from(jobInputs).where(eq(jobInputs.job_id, jobId));
  return rows.map((r) => ({ role: r.role, ref_kind: r.ref_kind as InputRef["ref_kind"], ref_id: r.ref_id }));
}

export async function countChildren(tx: Tx, jobId: string): Promise<number> {
  const [row] = await db(tx).select({ n: sql<number>`count(*)::int` }).from(jobs).where(eq(jobs.parent_job_id, jobId));
  return row?.n ?? 0;
}

export async function heartbeat(tx: Tx, executorId: string, now: Date): Promise<void> {
  await db(tx)
    .insert(workers)
    .values({ executor_id: executorId, started_at: now, heartbeat_at: now })
    .onConflictDoUpdate({ target: workers.executor_id, set: { heartbeat_at: now } });
}

export async function readWorkers(tx: Tx): Promise<{ executor_id: string; started_at: Date; heartbeat_at: Date }[]> {
  return db(tx).select().from(workers);
}
