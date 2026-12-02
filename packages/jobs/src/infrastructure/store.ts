// SQL of the engine (ADR-0016): every function takes the caller's `Tx`. State writes are conditional on
// (attempt, state) so a late writer changes nothing (ADR-0014 §5); locks are taken in tree order (depth, then id) so
// cancel, child submission and result writes cannot dead-lock or miss each other (ADR-0015 §1, §6).
import type { Tx } from "@erp4/platform";
import { connOf } from "@erp4/platform/connection";
import { and, asc, eq, inArray, lte, sql } from "drizzle-orm";
import type { Cost, InputRef, Micros, OutputRef } from "../contract/define.ts";
import type { JobState } from "../contract/enums.ts";
import { sumCosts } from "../domain/cost.ts";
import type { FailureRecord } from "../domain/failure.ts";
import { attempts, jobFiles, jobInputs, jobOutputs, jobs, workers } from "./tables.ts";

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
  readonly deadline_cap: Date | null;
  readonly run_seq: number | null;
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
  /** The parent's deadline, an upper bound for this attempt's own (children only, ADR-0015 §6). */
  readonly deadline_cap: Date | null;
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
    .values(inputs.map((i) => ({ job_id: jobId, role: i.role, ref_kind: i.ref_kind, ref_id: i.ref_id })))
    // Reopening a child binds its inputs again; a reference bound once stays one row (the order comes from params).
    .onConflictDoNothing();
}

export async function insertOutputs(tx: Tx, jobId: string, outputs: readonly OutputRef[]): Promise<void> {
  if (outputs.length === 0) return;
  await db(tx)
    .insert(jobOutputs)
    // The registrant's order is kept as `position` (ADR-0012 §2): `first` is position 0.
    .values(outputs.map((o, position) => ({ job_id: jobId, ref_kind: o.ref_kind, ref_id: o.ref_id, position })))
    .onConflictDoNothing({ target: [jobOutputs.job_id, jobOutputs.ref_kind, jobOutputs.ref_id] });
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

/** The distinct roots of the Jobs among `ids` (unknown ids name none), without locks; roots never change. */
export async function rootsOf(tx: Tx, ids: readonly string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const rows = await db(tx)
    .selectDistinct({ root: jobs.root_job_id })
    .from(jobs)
    .where(inArray(jobs.id, [...ids]));
  return rows.map((r) => r.root);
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

/** What starting an attempt fixes once (a replay of the start step keeps it): its deadline and start order. */
export interface Started {
  readonly deadline: Date | null;
  readonly run_seq: number | null;
}

/**
 * QUEUED → RUNNING for `attempt`; resets `handled` (ADR-0014 §5). The deadline (`deadline`, computed by the caller from
 * the first start) and, for an orchestration (`takeRunSeq`), the start order from the sequence are written once: a
 * replay finds them set and keeps them. Null when the attempt is no longer active.
 */
export async function markRunning(
  tx: Tx,
  jobId: string,
  attempt: number,
  now: Date,
  start: { readonly deadline: Date | null; readonly takeRunSeq: boolean },
): Promise<Started | null> {
  const updated = await db(tx)
    .update(attempts)
    .set({
      state: "RUNNING",
      started_at: sql`coalesce(${attempts.started_at}, ${now})`,
      deadline: sql`coalesce(${attempts.deadline}, ${start.deadline})`,
      // coalesce evaluates its second argument only when the first is null: the sequence advances once per attempt.
      ...(start.takeRunSeq
        ? { run_seq: sql`coalesce(${attempts.run_seq}, nextval('jobs.orchestration_run_seq'))` }
        : {}),
    })
    .where(and(eq(attempts.job_id, jobId), eq(attempts.attempt, attempt), inArray(attempts.state, ACTIVE)))
    .returning({ deadline: attempts.deadline, run_seq: attempts.run_seq });
  const row = updated[0];
  if (row === undefined) return null;
  await db(tx)
    .update(jobs)
    .set({ state: "RUNNING", handled: false, started_at: sql`coalesce(${jobs.started_at}, ${now})` })
    .where(and(eq(jobs.id, jobId), eq(jobs.current_attempt, attempt)));
  return { deadline: row.deadline, run_seq: row.run_seq };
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
 * Adds spending to an attempt once per `key` (`<execution>:<n>` for `addCost`, the caller's key for `recordCost`): a
 * leaf step that crashed and runs again records the same keys, so nothing is counted twice. False when the key was
 * already recorded.
 */
export async function addAttemptCost(tx: Tx, attemptId: string, key: string, micros: Micros): Promise<boolean> {
  return chargeAttempt(tx, attemptId, key, { status: "CONFIRMED", micros });
}

/** `addAttemptCost` with a cost of either status (a PENDING charge makes the attempt's total PENDING). */
export async function chargeAttempt(tx: Tx, attemptId: string, key: string, charge: Cost): Promise<boolean> {
  const [row] = await db(tx)
    .select({ cost: attempts.cost, cost_keys: attempts.cost_keys })
    .from(attempts)
    .where(eq(attempts.id, attemptId))
    .for("update");
  if (row === undefined) throw new Error(`Attempt ${attemptId} does not exist`);
  if (row.cost_keys.includes(key)) return false;
  const cost = sumCosts([row.cost as Cost | null, charge]);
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

/** J1 filters as the engine reads them (ADR-0040 §2.2); every field optional, all of them AND-ed. */
export interface JobFilter {
  /** `null` for platform-level Jobs (`scope = PLATFORM`). */
  readonly game_id: string | null;
  readonly types?: readonly string[];
  /** Types left out (visibility filtering by the registry). */
  readonly exclude_types?: readonly string[];
  readonly states?: readonly JobState[];
  readonly sources?: readonly string[];
  readonly root_only?: boolean;
  readonly parent_job_id?: string;
  readonly root_job_id?: string;
  readonly handled?: boolean;
  readonly target_kind?: string;
  readonly target_id?: string;
  readonly target_action?: string;
  readonly input_ref?: { readonly kind: string; readonly id: string };
  readonly output_ref?: { readonly kind: string; readonly id: string };
  readonly source_ref_id?: string;
  readonly created_at_from?: Date;
  readonly created_at_to?: Date;
  readonly finished_at_from?: Date;
  readonly finished_at_to?: Date;
  /** A suffix of the id (short code), lower-case. */
  readonly id_suffix?: string;
}

export type JobSortKey = "created_at" | "started_at" | "finished_at";
export interface JobSort {
  readonly key: JobSortKey;
  readonly desc: boolean;
}

function filterSql(filter: JobFilter) {
  const where = [
    filter.game_id === null ? sql`${jobs.game_id} IS NULL` : eq(jobs.game_id, filter.game_id),
    filter.types === undefined ? undefined : inArray(jobs.type, [...filter.types, ""]),
    filter.exclude_types === undefined || filter.exclude_types.length === 0
      ? undefined
      : sql`${jobs.type} NOT IN (${sql.join(
          filter.exclude_types.map((t) => sql`${t}`),
          sql`, `,
        )})`,
    filter.states === undefined ? undefined : inArray(jobs.state, [...filter.states]),
    filter.sources === undefined ? undefined : inArray(jobs.source, [...filter.sources]),
    filter.root_only === true ? sql`${jobs.parent_job_id} IS NULL` : undefined,
    filter.root_only === false ? sql`${jobs.parent_job_id} IS NOT NULL` : undefined,
    // Ids compared as text: a malformed id matches nothing instead of failing the cast.
    filter.parent_job_id === undefined ? undefined : sql`${jobs.parent_job_id}::text = ${filter.parent_job_id}`,
    filter.root_job_id === undefined ? undefined : sql`${jobs.root_job_id}::text = ${filter.root_job_id}`,
    filter.handled === undefined ? undefined : eq(jobs.handled, filter.handled),
    filter.target_kind === undefined ? undefined : eq(jobs.target_kind, filter.target_kind),
    filter.target_id === undefined ? undefined : eq(jobs.target_id, filter.target_id),
    filter.target_action === undefined ? undefined : eq(jobs.target_action, filter.target_action),
    filter.input_ref === undefined
      ? undefined
      : sql`EXISTS (SELECT 1 FROM jobs.job_inputs i WHERE i.job_id = ${jobs.id} AND i.ref_kind = ${filter.input_ref.kind} AND i.ref_id = ${filter.input_ref.id})`,
    filter.output_ref === undefined
      ? undefined
      : sql`EXISTS (SELECT 1 FROM jobs.job_outputs o WHERE o.job_id = ${jobs.id} AND o.ref_kind = ${filter.output_ref.kind} AND o.ref_id = ${filter.output_ref.id})`,
    filter.source_ref_id === undefined ? undefined : eq(jobs.source_ref_id, filter.source_ref_id),
    filter.created_at_from === undefined ? undefined : sql`${jobs.created_at} >= ${filter.created_at_from}`,
    filter.created_at_to === undefined ? undefined : sql`${jobs.created_at} < ${filter.created_at_to}`,
    filter.finished_at_from === undefined ? undefined : sql`${jobs.finished_at} >= ${filter.finished_at_from}`,
    filter.finished_at_to === undefined ? undefined : sql`${jobs.finished_at} < ${filter.finished_at_to}`,
    filter.id_suffix === undefined
      ? undefined
      : sql`right(${jobs.id}::text, ${filter.id_suffix.length}) = ${filter.id_suffix}`,
  ];
  return and(...where.filter((w) => w !== undefined));
}

/** One page of Jobs: the sort keys in order (missing times last), the id breaking ties in the first key's direction. */
export async function listJobs(
  tx: Tx,
  filter: JobFilter,
  sort: readonly JobSort[],
  page: { readonly offset: number; readonly limit: number },
): Promise<{ rows: JobRow[]; total: number }> {
  const where = filterSql(filter);
  const keys = sort.length === 0 ? [{ key: "created_at" as const, desc: true }] : sort;
  const order = keys.map((k) => (k.desc ? sql`${jobs[k.key]} DESC NULLS LAST` : sql`${jobs[k.key]} ASC NULLS LAST`));
  order.push((keys[0] as JobSort).desc ? sql`${jobs.id} DESC` : sql`${jobs.id} ASC`);
  const rows = await db(tx)
    .select()
    .from(jobs)
    .where(where)
    .orderBy(...order)
    .offset(page.offset)
    .limit(page.limit);
  const [counted] = await db(tx).select({ n: sql<number>`count(*)::int` }).from(jobs).where(where);
  return { rows: rows.map(asJob), total: counted?.n ?? 0 };
}

/** Every node of these trees, without locks. */
export async function readTrees(tx: Tx, rootIds: readonly string[]): Promise<JobRow[]> {
  if (rootIds.length === 0) return [];
  const rows = await db(tx)
    .select()
    .from(jobs)
    .where(inArray(jobs.root_job_id, [...rootIds]));
  return rows.map(asJob);
}

/** Every attempt of every node of these trees. */
export async function readTreesAttempts(
  tx: Tx,
  rootIds: readonly string[],
): Promise<(AttemptRow & { parent_job_id: string | null })[]> {
  if (rootIds.length === 0) return [];
  const rows = await db(tx)
    .select({ attempt: attempts, parent_job_id: jobs.parent_job_id })
    .from(attempts)
    .innerJoin(jobs, eq(jobs.id, attempts.job_id))
    .where(inArray(jobs.root_job_id, [...rootIds]))
    .orderBy(asc(attempts.job_id), asc(attempts.attempt));
  return rows.map((r) => ({ ...asAttempt(r.attempt), parent_job_id: r.parent_job_id }));
}

/** The inputs of these Jobs, by Job id. */
export async function readInputsOf(tx: Tx, jobIds: readonly string[]): Promise<Map<string, InputRef[]>> {
  const byJob = new Map<string, InputRef[]>(jobIds.map((id) => [id, []]));
  if (jobIds.length === 0) return byJob;
  const rows = await db(tx)
    .select()
    .from(jobInputs)
    .where(inArray(jobInputs.job_id, [...jobIds]))
    .orderBy(asc(jobInputs.job_id), asc(jobInputs.role), asc(jobInputs.ref_kind), asc(jobInputs.ref_id));
  for (const r of rows)
    byJob.get(r.job_id)?.push({ role: r.role, ref_kind: r.ref_kind as InputRef["ref_kind"], ref_id: r.ref_id });
  return byJob;
}

/** The number of outputs of these Jobs and the first one (the lowest `position`), by Job id. */
export async function readOutputsOf(
  tx: Tx,
  jobIds: readonly string[],
): Promise<Map<string, { count: number; first: OutputRef | null }>> {
  const byJob = new Map<string, { count: number; first: OutputRef | null }>(
    jobIds.map((id) => [id, { count: 0, first: null }]),
  );
  if (jobIds.length === 0) return byJob;
  const ids = sql.join(
    jobIds.map((id) => sql`${id}`),
    sql`, `,
  );
  const result = await db(tx).execute<{ job_id: string; n: number; ref_kind: string; ref_id: string }>(sql`
    SELECT DISTINCT ON (job_id) job_id, count(*) OVER (PARTITION BY job_id)::int AS n, ref_kind, ref_id
    FROM jobs.job_outputs WHERE job_id IN (${ids})
    ORDER BY job_id, position`);
  for (const r of result.rows) byJob.set(r.job_id, { count: r.n, first: { ref_kind: r.ref_kind, ref_id: r.ref_id } });
  return byJob;
}

/** Unfinished Jobs that bound any of these references as inputs (a holder blocks deleting the referenced object). */
export async function inputHolders(
  tx: Tx,
  refKind: string,
  refIds: readonly string[],
): Promise<{ ref_id: string; job_id: string; type: string }[]> {
  if (refIds.length === 0) return [];
  return db(tx)
    .select({ ref_id: jobInputs.ref_id, job_id: jobs.id, type: jobs.type })
    .from(jobInputs)
    .innerJoin(jobs, eq(jobs.id, jobInputs.job_id))
    .where(and(eq(jobInputs.ref_kind, refKind), inArray(jobInputs.ref_id, [...refIds]), inArray(jobs.state, ACTIVE)))
    .orderBy(asc(jobInputs.ref_id), asc(jobs.id));
}

/** A registered temporary file (ADR-0014 §6, ADR-0018). */
export interface FileRow {
  readonly job_id: string;
  readonly name: string;
  readonly media_type: string;
  readonly size_bytes: number;
  readonly storage_key: string;
  readonly expires_at: Date;
}

export async function insertFiles(tx: Tx, rows: readonly FileRow[]): Promise<void> {
  if (rows.length > 0)
    await db(tx)
      .insert(jobFiles)
      .values([...rows]);
}

export async function readFile(tx: Tx, jobId: string, name: string): Promise<FileRow | undefined> {
  const rows = await db(tx)
    .select()
    .from(jobFiles)
    .where(and(eq(jobFiles.job_id, jobId), eq(jobFiles.name, name)));
  return rows[0];
}

/** Files expired at `now`, locked; rows another purge holds are skipped (it deletes them). */
export async function lockExpiredFiles(tx: Tx, now: Date): Promise<FileRow[]> {
  return db(tx)
    .select()
    .from(jobFiles)
    .where(lte(jobFiles.expires_at, now))
    .orderBy(asc(jobFiles.job_id), asc(jobFiles.name))
    .for("update", { skipLocked: true });
}

export async function deleteFiles(tx: Tx, rows: readonly Pick<FileRow, "job_id" | "name">[]): Promise<void> {
  for (const row of rows)
    await db(tx)
      .delete(jobFiles)
      .where(and(eq(jobFiles.job_id, row.job_id), eq(jobFiles.name, row.name)));
}

/** The storage keys among `keys` that a registered file uses. */
export async function registeredKeys(tx: Tx, keys: readonly string[]): Promise<Set<string>> {
  if (keys.length === 0) return new Set();
  const rows = await db(tx)
    .select({ key: jobFiles.storage_key })
    .from(jobFiles)
    .where(inArray(jobFiles.storage_key, [...keys]));
  return new Set(rows.map((r) => r.key));
}

/**
 * Locks these Jobs without waiting (rows locked elsewhere are left out and their state unknown): a purge holds a Job
 * while it deletes its unregistered objects, so a retry cannot open an attempt that writes them meanwhile.
 */
export async function lockJobsNoWait(tx: Tx, ids: readonly string[]): Promise<{ id: string; state: JobState }[]> {
  if (ids.length === 0) return [];
  const rows = await db(tx)
    .select({ id: jobs.id, state: jobs.state })
    .from(jobs)
    .where(inArray(jobs.id, [...ids]))
    .orderBy(asc(jobs.id))
    .for("update", { skipLocked: true });
  return rows.map((r) => ({ id: r.id, state: r.state as JobState }));
}

/** The Jobs among `ids` (no lock), in no particular order; unknown ids are left out. */
export async function readJobs(tx: Tx, ids: readonly string[]): Promise<JobRow[]> {
  if (ids.length === 0) return [];
  const rows = await db(tx)
    .select()
    .from(jobs)
    .where(inArray(jobs.id, [...ids]));
  return rows.map(asJob);
}

/** Which of these ids are Jobs at all. */
export async function existingJobs(tx: Tx, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await db(tx)
    .select({ id: jobs.id })
    .from(jobs)
    .where(inArray(jobs.id, [...ids]));
  return new Set(rows.map((r) => r.id));
}
