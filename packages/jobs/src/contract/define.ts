// Job type and queue declarations (ADR-0014 §2, ADR-0015 §3, §5): values handed to the engine, checked at assembly.
// Execution code sees only the contexts below; nothing here exposes DBOS (ADR-0014 §8).
import type { Logger, Tx } from "@erp4/platform";
import type { ComputeTask } from "@erp4/sdk";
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
}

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

/** What a type's success transaction receives; it writes business rows with `tx` and names what it produced. */
export interface SuccessInput<R> {
  readonly job_id: string;
  readonly game_id: string | null;
  readonly attempt: number;
  readonly result: R;
}

export interface SuccessOutput {
  readonly outputs?: readonly OutputRef[];
}

/** The capabilities every execution sees. */
export interface JobContext<P> {
  readonly job_id: string;
  readonly attempt: number;
  readonly game_id: string | null;
  readonly params: P;
  /** The time the Job was accepted: the same on every retry and replay. */
  now(): Date;
  /** A 32-bit seed derived from the Job id. */
  seed(): number;
  /** Reports progress of the current attempt (not a checkpoint; writing it again is harmless). */
  progress(done: number, total: number): Promise<void>;
  readonly log: Logger;
}

export interface LeafContext<P> extends JobContext<P> {
  /** Fires when the attempt is canceled or its deadline passes; long work must observe it (ADR-0015 §2). */
  readonly signal: AbortSignal;
  /** Adds money this execution has just spent to the current attempt (ADR-0019 §5). */
  addCost(micros: Micros): Promise<void>;
  /** Runs a CPU task on the thread pool, aborted with `signal` (ADR-0015 §8). */
  compute<I, O>(task: ComputeTask<I, O>, input: I): Promise<O>;
}

/** How a child ended, as its parent sees it (serialisable, replay-safe). */
export type ChildOutcome =
  | { readonly state: "SUCCEEDED"; readonly job_id: string; readonly result: unknown }
  | { readonly state: "FAILED"; readonly job_id: string; readonly code: string; readonly retryable: boolean }
  | { readonly state: "CANCELED"; readonly job_id: string };

/**
 * What waiting returned once every child ended. A required child's failure, a closed tree and the deadline never come
 * back here: the engine ends the attempt itself (ADR-0015 §1–§2, §6).
 */
export interface ChildrenOutcome {
  readonly children: Readonly<Record<string, ChildOutcome>>;
}

export interface OrchestrationContext<P> extends JobContext<P> {
  /** A checkpointed step: done once, replayed from its stored result (a small JSON value). */
  step<T>(name: string, work: (signal: AbortSignal) => Promise<T>): Promise<T>;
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

interface JobTypeBase<P extends z.ZodObject, R extends z.ZodType> {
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
  /** Required on a partitioned queue: the partition key, computed at acceptance (ADR-0015 §3). */
  readonly partitionKey?: (params: z.output<P>) => string;
  /** Part of the code fingerprint besides the parameter schema (a game sets its package version hash). */
  readonly codeVersion?: string;
  /** Runs inside the success transaction (write business rows, name outputs); nothing slow here (ADR-0014 §4). */
  readonly commit?: (tx: Tx, success: SuccessInput<z.output<R>>) => Promise<SuccessOutput>;
}

export interface LeafJobType<P extends z.ZodObject = z.ZodObject, R extends z.ZodType = z.ZodType>
  extends JobTypeBase<P, R> {
  readonly execution: "LEAF";
  /** One step; must be safe to run again (crash recovery reruns an unfinished step). */
  execute(ctx: LeafContext<z.output<P>>, params: z.output<P>): Promise<z.input<R>>;
  readonly retry?: RetryPolicy;
}

export interface OrchestratedJobType<P extends z.ZodObject = z.ZodObject, R extends z.ZodType = z.ZodType>
  extends JobTypeBase<P, R> {
  readonly execution: "ORCHESTRATED";
  /** Workflow code: deterministic outside `ctx.step`. */
  run(ctx: OrchestrationContext<z.output<P>>, params: z.output<P>): Promise<z.input<R>>;
  /** Types it may submit as children (the queue dead-lock check walks them). */
  readonly childTypes: readonly string[];
}

export type JobType<P extends z.ZodObject = z.ZodObject, R extends z.ZodType = z.ZodType> =
  | LeafJobType<P, R>
  | OrchestratedJobType<P, R>;

// biome-ignore lint/suspicious/noExplicitAny: a registry holds types of every parameter and result shape.
export type AnyJobType = JobType<any, any>;

export function defineJob<P extends z.ZodObject, R extends z.ZodType>(type: LeafJobType<P, R>): LeafJobType<P, R>;
export function defineJob<P extends z.ZodObject, R extends z.ZodType>(
  type: OrchestratedJobType<P, R>,
): OrchestratedJobType<P, R>;
export function defineJob(type: AnyJobType): AnyJobType {
  return type;
}
