// Job type and queue declarations (ADR-0014 §2, ADR-0015 §3, §5): values handed to the engine, checked at assembly.
// Execution code sees only the contexts below; nothing here exposes DBOS (ADR-0014 §8).
import type { Logger, Tx } from "@erp4/platform";
import type { ChildOutcome, ChildrenOutcome, ComputeTask, FlowNode } from "@erp4/sdk";
import type { z } from "zod";
import type { CostStatus, JobKind, JobVisibility, RefKind } from "./enums.ts";

/** Money in integer micro units per ISO 4217 currency (ADR-0019 §5). */
export type Micros = Readonly<Record<string, number>>;

export interface Cost {
  readonly status: CostStatus;
  readonly micros: Micros;
}

/** Engine-level automatic retry, leaf types only (ADR-0015 §5). */
export interface RetryPolicy {
  /** Extra executions after the first one. */
  readonly max: number;
  /** Delay before the n-th retry is `backoff_ms * 2^(n-1)`. */
  readonly backoff_ms: number;
  /** Error codes retried automatically. */
  readonly on: readonly string[];
}

/** A queue, with DBOS's field names; any `partition*` limit makes it partitioned (ADR-0015 §3, M1 conclusion). */
export interface QueueDeclaration {
  readonly name: string;
  readonly globalConcurrency?: number;
  readonly workerConcurrency?: number;
  readonly partitionConcurrency?: number;
  readonly rateLimit?: { readonly limitPerPeriod: number; readonly periodSec: number };
  /**
   * How often DBOS looks for work on this queue, at least (DBOS `minPollingIntervalMs`; its default is 1000). Hot queues
   * set 200 ms so a child starts soon after its submission (ADR-0014 §8, M7).
   */
  readonly minPollingIntervalMs?: number;
}

/**
 * A maintenance hook run every minute in its own transaction (ADR-0014 §7, ADR-0013 §2: explicit host wiring through
 * `register`). `now` is the tick's time from the engine's clock, the same for every scanner of one tick (ADR-0017 §1).
 */
export interface MaintenanceScanner {
  readonly name: string;
  scan(tx: Tx, now: Date): Promise<void>;
}

/**
 * 平台 CPU 队列的名字（ADR-0015 §3、§8）：线程池（`ctx.compute`）上的叶子排在这里，并发等于线程数，排队等线程的时间
 * 不计入截止；编排类型不得放在这里（等待子 Job 时会占住一个线程名额）。游戏经 SDK 的 `GAME_QUEUES` 声明同一个名字。
 */
export const COMPUTE_QUEUE_NAME = "jobs.compute";

/**
 * 重计算编排的队列（ADR-0015 §3，M7）：只收编排，并发是线程数的 2 倍。编排一开跑就占名额、计时，若几十个编排同时
 * 开跑而它们的 CPU 子 Job 在 `jobs.compute` 排长队，编排自己会在运行中超时；超出的编排改在根排队阶段等（排队不计时）。
 */
export const COMPUTE_ORCHESTRATION_QUEUE_NAME = "jobs.compute_orchestration";

export function defineQueue<const Q extends QueueDeclaration>(queue: Q): Q {
  return queue;
}

/**
 * Whether a queue limits anything: a parent waiting on it holds a slot, so a descendant needing a slot of the same
 * queue can dead-lock (ADR-0015 §3).
 */
export function isLimitedQueue(queue: QueueDeclaration): boolean {
  return (
    queue.globalConcurrency !== undefined ||
    queue.workerConcurrency !== undefined ||
    queue.partitionConcurrency !== undefined ||
    queue.rateLimit !== undefined
  );
}

export function isPartitionedQueue(queue: QueueDeclaration): boolean {
  return queue.partitionConcurrency !== undefined;
}

/** A neutral reference an attempt produced (`job_outputs`, ADR-0012 §2). */
export interface OutputRef {
  readonly ref_kind: string;
  readonly ref_id: string;
}

/** A neutral reference a Job consumes (`job_inputs`). */
export interface InputRef {
  readonly role: string;
  readonly ref_kind: RefKind;
  readonly ref_id: string;
}

/** The frozen execution basis of a Job: the admission hook's part plus the engine's code fingerprint. */
export type Basis = Readonly<Record<string, unknown>>;

/**
 * What a type's admission hook sees (ADR-0014 §3): a root after the idempotency check, a child after its path is
 * locked, both before any row is written, in the admitting transaction. `parent` is set for a child: its parent's
 * frozen basis, which the child inherits (its keys win over the hook's).
 */
export interface AdmitRequest<P> {
  readonly game_id: string | null;
  readonly type: string;
  readonly params: P;
  readonly parent: { readonly job_id: string; readonly basis: Basis } | null;
}

/** What admission freezes and binds besides the parameters: part of the basis and neutral input references. */
export interface AdmitDecision {
  readonly basis?: Basis;
  readonly inputs?: readonly InputRef[];
}

/** What a root admission hook sees (`rootAdmit`): the root being admitted. */
export interface RootAdmitRequest {
  readonly game_id: string | null;
  /** The root's type. */
  readonly type: string;
}

/** What a root admission hook freezes into the root's basis. */
export interface RootAdmitDecision {
  readonly basis: Basis;
}

/**
 * What a type's success transaction receives (ADR-0014 §4): the parameters, the frozen basis and what the execution
 * returned (`result`: object references, never bytes). It writes business rows with `tx`.
 */
export interface SuccessInput<P, S> {
  readonly job_id: string;
  readonly game_id: string | null;
  readonly attempt: number;
  readonly params: P;
  readonly basis: Basis;
  readonly result: S;
}

/** The final result (checked against the type's `result` schema, then stored) and the references it produced. */
export interface SuccessOutput<R> {
  readonly result: R;
  readonly outputs?: readonly OutputRef[];
}

/** The capabilities every execution sees. */
export interface JobContext<P> {
  readonly job_id: string;
  readonly attempt: number;
  readonly game_id: string | null;
  readonly params: P;
  /** The frozen execution basis (admission hook's part, inherited by children, plus the fingerprint). */
  readonly basis: Basis;
  /** The time the Job was accepted: the same on every retry and replay. */
  now(): Date;
  /** A 32-bit seed derived from the Job id. */
  seed(): number;
  /** Reports progress of the current attempt (not a checkpoint; writing it again is harmless). */
  progress(done: number, total: number): Promise<void>;
  readonly log: Logger;
}

/** Spending charged to one attempt by a platform leaf (`recordCost`, ADR-0014 §4); counted once per `key`. */
export interface AttemptCharge {
  readonly job_id: string;
  readonly attempt: number;
  /** Stable for the spending it names (images: `images:<job_id>:<seq>`); a repeated key records nothing. */
  readonly key: string;
  readonly cost: Cost;
}

/**
 * What `guard` throws when the attempt is no longer the live one (canceled, ended, superseded): the caller rolls its
 * transaction back and lets the error out of `execute`, and the engine closes the attempt. Never caught by business
 * code to go on.
 */
export class AttemptClosedError extends Error {
  readonly job_id: string;
  readonly attempt: number;
  constructor(jobId: string, attempt: number) {
    super(`attempt ${attempt} of Job ${jobId} is no longer alive`);
    this.name = "AttemptClosedError";
    this.job_id = jobId;
    this.attempt = attempt;
  }
}

export interface LeafContext<P> extends JobContext<P> {
  /** Fires when the attempt is canceled or its deadline passes; long work must observe it (ADR-0015 §2). */
  readonly signal: AbortSignal;
  /** Adds money this execution has just spent to the current attempt (ADR-0019 §5). */
  addCost(micros: Micros): Promise<void>;
  /** Runs a CPU task on the thread pool, aborted with `signal` (ADR-0015 §8). */
  compute<I, O>(task: ComputeTask<I, O>, input: I): Promise<O>;
  /**
   * Platform leaves only (ADR-0014 §4; never handed to game code through the SDK). The attempt's frozen deadline in
   * epoch milliseconds (ADR-0015 §6), null without one: checked before an action that cannot be aborted (a paid send
   * must finish before it).
   */
  readonly deadline_ms: number | null;
  /**
   * Platform leaves only. In the caller's transaction, locks this Job's path in the engine's lock order and confirms
   * the attempt is still alive (not canceled, not ended, still the current attempt); otherwise throws
   * `AttemptClosedError`. Call it first, then lock the module's own rows (jobs before the module, like the success
   * transaction).
   */
  guard(tx: Tx): Promise<void>;
  /**
   * Platform leaves only. In the caller's transaction, adds `cost` to the named attempt unless `key` was recorded on it
   * already; returns whether it was recorded. Rolls back with the caller.
   */
  recordCost(tx: Tx, charge: AttemptCharge): Promise<boolean>;
}

/**
 * How a child ended and what waiting returned: the SDK's types, so platform and game orchestrations see the same
 * values. A required child's failure, a closed tree and the deadline never come back from waiting: the engine ends the
 * attempt itself (ADR-0015 §1–§2, §6).
 */
export type { ChildOutcome, ChildrenOutcome };

export interface OrchestrationContext<P> extends JobContext<P> {
  /** A checkpointed step: done once, replayed from its stored result (a small JSON value). */
  step<T>(name: string, work: (signal: AbortSignal, compute: LeafContext<P>["compute"]) => Promise<T>): Promise<T>;
  /** A CPU task as its own step. */
  compute<I, O>(task: ComputeTask<I, O>, input: I): Promise<O>;
  /** Submits (or finds again) the child under `callKey`, stable and unique within this parent. */
  submitChild(
    callKey: string,
    type: string,
    params: Readonly<Record<string, unknown>>,
    options: { readonly required: boolean; readonly inputs?: readonly InputRef[] },
  ): Promise<void>;
  /** Waits until every listed child ended; one step (ADR-0015 §2). */
  awaitChildren(callKeys: readonly string[]): Promise<ChildrenOutcome>;
}

/** A step's title, shown for its key on the attempt timeline (ADR-0027). */
export interface StepTitle {
  readonly key: string;
  readonly title: string;
}

interface JobTypeBase<P extends z.ZodObject, R extends z.ZodType, S> {
  /** `<namespace>.<name>`, lower snake segments. */
  readonly type: string;
  readonly title: string;
  readonly description: string;
  readonly visibility: JobVisibility;
  readonly kind: JobKind;
  readonly params: P;
  readonly result: R;
  /** Codes it may fail with (its own and platform codes); others become INTERNAL_ERROR. */
  readonly errors: readonly string[];
  readonly queue: string;
  /** Per attempt: the deadline is `min(start of the attempt window + timeout, parent's deadline)`. */
  readonly timeout_ms?: number;
  /**
   * Titles of the steps an execution names (`ctx.step` names, the platform's own steps), shown on the attempt timeline
   * by key (G3 `JobType.steps`, ADR-0027; agent 裁决，M5). Keys unique within the type, titles not empty.
   */
  readonly steps?: readonly StepTitle[];
  /** 工序及其执行证据绑定，受理时由引擎冻结到本任务依据。 */
  readonly flow?: readonly FlowNode[];
  /** Required on a partitioned queue: the partition key, computed at acceptance (ADR-0015 §3). */
  readonly partitionKey?: (params: z.output<P>) => string;
  /** Part of the code fingerprint besides the parameter schema (a game sets its package version hash). */
  readonly codeVersion?: string;
  /**
   * The admission hook of the module that registered the type (ADR-0014 §3): checks and locks what the Job needs and
   * returns what to freeze and bind. Throwing an AppError refuses the admission (a child's refusal fails its parent).
   * Also runs when a failed child is reopened (its inputs are bound again, duplicates ignored; its basis is kept).
   */
  admit?(tx: Tx, request: AdmitRequest<z.output<P>>): Promise<AdmitDecision>;
  /**
   * The root admission hook of a type reachable from a root (ADR-0019 §1): runs when any root whose call closure — the
   * root type itself and every descendant type through `childTypes`, as assembly computed it — contains this type is
   * admitted, `validate_only` included, after the parameters and the caller's precheck and before the root type's own
   * hook. Throwing an AppError refuses the admission; the basis it returns is frozen into the root's and inherited by
   * the whole tree.
   */
  rootAdmit?(tx: Tx, request: RootAdmitRequest): Promise<RootAdmitDecision>;
  /**
   * Runs inside the success transaction (ADR-0014 §4): business writes, then the final result and the produced
   * references. Without it, what the execution returned is the result. Nothing slow here.
   */
  commit?(tx: Tx, success: SuccessInput<z.output<P>, S>): Promise<SuccessOutput<z.input<R>>>;
}

export interface LeafJobType<P extends z.ZodObject = z.ZodObject, R extends z.ZodType = z.ZodType, S = z.input<R>>
  extends JobTypeBase<P, R, S> {
  readonly execution: "LEAF";
  /** One step; must be safe to run again (crash recovery reruns an unfinished step). JSON-serialisable result. */
  execute(ctx: LeafContext<z.output<P>>, params: z.output<P>): Promise<S>;
  readonly retry?: RetryPolicy;
}

/**
 * A temporary file a leaf execution wrote for its Job (ADR-0014 §6, ADR-0018): the bytes are in object storage under
 * `exports/<job_id>/<name>`; only this reference crosses the checkpoint. The name follows the file convention of
 * `@erp4/sdk` (`exportFileProblems`), checked before anything is written.
 */
export interface JobFile {
  readonly name: string;
  readonly media_type: string;
  readonly size_bytes: number;
}

/** 文件读取依据全部来自入库的 Job 与文件登记，业务授权不得信任下载请求自报的参数。 */
export interface FileReadRequest<P> {
  readonly job_id: string;
  readonly game_id: string | null;
  readonly params: P;
  readonly basis: Basis;
  readonly file: JobFile;
}

/**
 * What a leaf execution of a file-producing type returns (ADR-0014 §6): `value` is the type's own result (checked
 * against `result`, or handed to `commit`), `files` the files it wrote. The engine fills the shell's `result.files[]`
 * from them and registers `jobs.job_files` in the success transaction; `commit` never writes `files[]`.
 */
export interface LeafFilesOutput<S> {
  readonly value: S;
  readonly files: readonly JobFile[];
}

/** The context of a file-producing leaf execution: a leaf context that can write the Job's temporary files. */
export interface FilesLeafContext<P> extends LeafContext<P> {
  /**
   * Checks the name against the file convention (EXPORT_OUTPUT_INVALID, not retryable, nothing written), writes the
   * bytes to `exports/<job_id>/<name>` and returns the reference to put in `files`. Writing the same name again (a
   * re-run step) replaces the object.
   */
  writeFile(name: string, mediaType: string, bytes: Uint8Array): Promise<JobFile>;
}

/**
 * A leaf type whose execution produces temporary files (exports, ADR-0026 §5). Its `result` describes `value` only and
 * must be an object schema without a `files` key: the engine adds the shell's `files[]` next to the type's own fields.
 */
export interface FilesLeafJobType<P extends z.ZodObject = z.ZodObject, R extends z.ZodType = z.ZodType, S = z.input<R>>
  extends JobTypeBase<P, R, S> {
  readonly execution: "LEAF";
  readonly files: true;
  /** 每次读取前在调用者事务中重新授权。抛错立即拒绝，取得的锁持有到文件流打开。 */
  authorizeFile?(tx: Tx, request: FileReadRequest<z.output<P>>): Promise<void>;
  /** One step; must be safe to run again. */
  execute(ctx: FilesLeafContext<z.output<P>>, params: z.output<P>): Promise<LeafFilesOutput<S>>;
  readonly retry?: RetryPolicy;
}

/**
 * The caller's precondition check an object-action endpoint hands to admission (ADR-0014 §3, ADR-0009): `:allocate`'s
 * `If-Match` and the object's state. The engine calls it after the idempotency replay and before the type's admission
 * hook, in the admitting transaction, so a replay answers with the original Job even when the object changed since.
 * Throwing an AppError refuses the admission.
 */
export type CallerPrecheck = (tx: Tx) => Promise<void>;

export interface OrchestratedJobType<
  P extends z.ZodObject = z.ZodObject,
  R extends z.ZodType = z.ZodType,
  S = z.input<R>,
> extends JobTypeBase<P, R, S> {
  readonly execution: "ORCHESTRATED";
  /** Workflow code: deterministic outside `ctx.step`. */
  run(ctx: OrchestrationContext<z.output<P>>, params: z.output<P>): Promise<S>;
  /** Types it may submit as children (the queue dead-lock check walks them). */
  readonly childTypes: readonly string[];
}

export type JobType<P extends z.ZodObject = z.ZodObject, R extends z.ZodType = z.ZodType, S = z.input<R>> =
  | LeafJobType<P, R, S>
  | FilesLeafJobType<P, R, S>
  | OrchestratedJobType<P, R, S>;

// biome-ignore lint/suspicious/noExplicitAny: a registry holds types of every parameter, result and execution shape.
export type AnyJobType = JobType<any, any, any>;

/** A type whose execution returns its result as is (no `commit`, or a `commit` that keeps the execution's shape). */
export function defineJob<P extends z.ZodObject, R extends z.ZodType, S = z.input<R>>(
  type: LeafJobType<P, R, S>,
): LeafJobType<P, R, S>;
export function defineJob<P extends z.ZodObject, R extends z.ZodType, S = z.input<R>>(
  type: FilesLeafJobType<P, R, S>,
): FilesLeafJobType<P, R, S>;
export function defineJob<P extends z.ZodObject, R extends z.ZodType, S = z.input<R>>(
  type: OrchestratedJobType<P, R, S>,
): OrchestratedJobType<P, R, S>;
export function defineJob(type: AnyJobType): AnyJobType {
  return type;
}

/** Whether a type's leaf execution writes temporary files (`FilesLeafJobType`). */
export function writesFiles(type: AnyJobType): type is FilesLeafJobType {
  return type.execution === "LEAF" && "files" in type && type.files === true;
}
