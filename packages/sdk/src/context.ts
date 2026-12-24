// What game code sees while a Job runs (ADR-0027 §4): no database, storage or HTTP, only these capabilities.
import type { AttributeValues } from "./attributes.ts";

export interface InputItem {
  /** 只含已绑定输入的直接来源标识，用于核对衍生件的原料。 */
  readonly sources?: readonly { readonly role: string; readonly item_id: string }[];
  readonly item_id: string;
  readonly product: string;
  readonly attributes: AttributeValues;
  readonly content: Uint8Array;
  readonly media_type: string;
  /** SHA-256 of `content` (lower-case hex, checked when read): what `images.generate` takes as a reference. */
  readonly sha256: string;
}

export interface Evidence {
  readonly id: string;
  readonly media_type: string;
  readonly content: Uint8Array;
}

/**
 * A CPU task run on the thread pool (`ctx.compute`): the module file and export the worker loads. `I` and `O` only
 * type the call; the engine owns how it runs.
 */
export interface ComputeTask<I, O> {
  readonly id: string;
  readonly file: string;
  readonly export: string;
  /**
   * The `ArrayBuffer`s of `input` to move to the thread instead of copying (ADR-0014 §4, ADR-0026 §5): they are
   * detached on the caller's side once the task starts, so list only buffers nothing else reads afterwards, each once
   * and whole (copy a slice of a larger buffer into its own exact-length buffer first). The task file moves its result
   * back with piscina's `move`, or declares `moveResult`.
   */
  readonly transfer?: (input: I) => readonly ArrayBuffer[];
  /**
   * The result is a buffer (or a view on an exact-length one) nothing else in the thread holds: the engine moves it
   * back instead of copying, so the task file needs no engine import (platform task files cannot depend on the
   * engine, ADR-0003).
   */
  readonly moveResult?: true;
  /** Phantom: never set at runtime. */
  readonly __types?: (input: I) => O;
}

export function defineComputeTask<I, O>(task: Omit<ComputeTask<I, O>, "__types">): ComputeTask<I, O> {
  return task;
}

export interface GameLogger {
  info(event: string, fields?: Readonly<Record<string, unknown>>): void;
  warn(event: string, fields?: Readonly<Record<string, unknown>>): void;
  error(event: string, fields?: Readonly<Record<string, unknown>>): void;
}

export interface GameContext<P> {
  /** 仅声明建模器的生产叶子可用，执行平台已冻结的建模参数。 */
  buildModel?(): Promise<Uint8Array>;
  /** 同一个 GLB 的全套原图，顺序与制作包声明一致。 */
  readonly modelSeries?: readonly { operation: string; png: Uint8Array; width: number; height: number }[];
  /** 读取已绑定的模型渲染记录，或本次建模一同烘焙的原图。 */
  readModelRender?(): Promise<{ png: Uint8Array; image_id: string; width: number; height: number }>;
  readonly job_id: string;
  readonly params: P;
  /**
   * The input item bound to a source role (`index`, from 0, for a many-role; none for a single role); its content is
   * checked against its digest. A role `<parameter>.<source role>` reads the sources admission bound with a single
   * item reference whose source role is `propagate` (ADR-0042 §6), e.g. `readInput("style.references", 0)`.
   * The role must be bound: an unbound role is a bug in the game code. An item whose
   * content is gone ends the Job with `JOB_INPUT_MISSING` (not retried).
   */
  readInput(role: string, index?: number): Promise<InputItem>;
  /**
   * Like `readInput`, for an optional role: null when the role is not bound (or `index` is past a many-role's end),
   * so the game can tell whether an optional source was given.
   */
  readOptionalInput(role: string, index?: number): Promise<InputItem | null>;
  readEvidence(id: string): Promise<Evidence>;
  /** The audio candidate an `audio.generate` child returned (`evidence_id`); gone after the retention setting: EVIDENCE_EXPIRED. */
  readAudioEvidence(id: string): Promise<Evidence>;
  compute<I, O>(task: ComputeTask<I, O>, input: I): Promise<O>;
  progress(done: number, total: number): Promise<void>;
  /** The time the Job was accepted, frozen: the same on every retry and replay. */
  now(): Date;
  /** A 32-bit seed from the parameters or the Job id; feed it to a seeded generator. */
  seed(): number;
  /** Ends the Job with a declared error code. */
  fail(code: string, detail?: string): never;
  readonly log: GameLogger;
}

/**
 * How a child Job ended, as the parent sees it (serialisable, replay-safe). A failed child carries its failure code and
 * whether that failure can be retried (taken from its failure record, not from the code's default: a parent that
 * fails because of it must not look retryable when the child's failure is not, ADR-0015 §4); a canceled one carries
 * `JOB_CANCELED` and can run again.
 */
export type ChildOutcome =
  | { readonly state: "SUCCEEDED"; readonly job_id: string; readonly result: unknown }
  | {
      readonly state: "FAILED" | "CANCELED";
      readonly job_id: string;
      readonly code: string;
      readonly retryable: boolean;
    };

/**
 * What waiting for children returned once every listed child ended (ADR-0015 §2). Only optional children can end
 * other than SUCCEEDED here: a required child's failure, a closed tree and the deadline end the attempt in the engine,
 * and the orchestration code after the wait never runs.
 */
export interface ChildrenOutcome {
  readonly kind: "DONE";
  readonly children: Readonly<Record<string, ChildOutcome>>;
}

/**
 * What one `audio.generate` request needs of the model frozen for its type: its own parameters with the prompt reduced to
 * its length (`prompt_length`) and the image references to their number (ADR-0042 §7).
 */
export interface AudioModelNeeds {
  readonly type: "SFX" | "MUSIC" | "VOICE";
  readonly prompt_length: number;
  readonly duration_ms?: number | undefined;
  readonly image_references?: number | undefined;
  readonly lyrics?: string | undefined;
  readonly instrumental?: boolean | undefined;
  readonly sections?:
    | readonly { readonly start_ms: number; readonly end_ms: number; readonly text: string }[]
    | undefined;
  readonly bpm?: number | undefined;
  readonly musical_key?: string | undefined;
  readonly vocals?: string | undefined;
  readonly speakers?: readonly { readonly name: string; readonly voice: string }[] | undefined;
  readonly style?: string | undefined;
  readonly output_format?: "MP3" | "WAV" | undefined;
}

export interface OrchestrationContext<P> extends GameContext<P> {
  /**
   * Why the model frozen for this tree (the root's audio setting of `needs.type`; `model` is the request's own override)
   * cannot serve `needs`: one line per problem, empty when it can. Ask before submitting an `audio.generate` child, to
   * fail with the game's own code instead of the platform's admission refusal; the Job type must reach `audio.generate`
   * through `child_types`. An empty pair of that type throws (AUDIO_PROVIDER_NOT_SET).
   */
  audioModelProblems(needs: AudioModelNeeds, model?: string): readonly string[];
  /** A checkpointed step: done once, replayed from its stored result. */
  step<T>(name: string, work: () => Promise<T>): Promise<T>;
  /** Submits a child Job under a stable key unique within this parent. */
  submitChild(
    callKey: string,
    type: string,
    params: Readonly<Record<string, unknown>>,
    options: { readonly required: boolean },
  ): Promise<void>;
  awaitChildren(callKeys: readonly string[]): Promise<ChildrenOutcome>;
}
