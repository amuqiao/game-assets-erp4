// @erp4/sdk/testing: fake contexts for game unit tests (ADR-0028 §3): inputs and evidence are given up front, time and
// seed are fixed, progress and log lines are recorded, `fail` throws `GameFailure` like the engine expects. The
// orchestration fake runs steps once (in order, recorded), records submitted children and answers `awaitChildren` from
// the outcomes the test gives (or from a `children` function that plays the child).
import type {
  AudioModelNeeds,
  ChildOutcome,
  ChildrenOutcome,
  ComputeTask,
  Evidence,
  GameContext,
  InputItem,
  OrchestrationContext,
} from "../context.ts";
import { GameFailure } from "../errors.ts";
import { type TestInputItem, withDigest } from "./inputs.ts";

export interface FakeContextOptions<P> {
  readonly params: P;
  readonly modelSeries?: GameContext<unknown>["modelSeries"];
  readonly buildModel?: GameContext<P>["buildModel"];
  readonly job_id?: string;
  /** 平台渲染能力的显式替身，未提供时不绑定。 */
  readonly readModelRender?: GameContext<P>["readModelRender"];
  /** Input items by source role, in order; `sha256` is computed from the content, as the engine checks it. */
  readonly inputs?: Readonly<Record<string, readonly TestInputItem[]>>;
  /** Evidence `readEvidence` returns by id (ADR-0027 §5); any other id fails with EVIDENCE_EXPIRED. */
  readonly evidence?: readonly Evidence[];
  /** Audio evidence `readAudioEvidence` returns by id; any other id fails with EVIDENCE_EXPIRED. */
  readonly audio_evidence?: readonly Evidence[];
  /** RFC 3339; default 2026-01-01T00:00:00Z. */
  readonly now?: string;
  readonly seed?: number;
  /** Runs compute tasks in-process (e.g. by importing the task's function); without it `compute` throws. */
  readonly compute?: (task: ComputeTask<unknown, unknown>, input: unknown) => Promise<unknown>;
}

export interface FakeLogLine {
  readonly level: "info" | "warn" | "error";
  readonly event: string;
  readonly fields: Readonly<Record<string, unknown>>;
}

export interface FakeContext<P> extends GameContext<P> {
  readonly progressCalls: readonly { readonly done: number; readonly total: number }[];
  readonly logLines: readonly FakeLogLine[];
}

export function createFakeContext<P>(options: FakeContextOptions<P>): FakeContext<P> {
  const progressCalls: { done: number; total: number }[] = [];
  const logLines: FakeLogLine[] = [];
  const now = new Date(options.now ?? "2026-01-01T00:00:00Z");
  if (Number.isNaN(now.getTime())) throw new Error(`Fake context: invalid now "${options.now}"`);
  const log =
    (level: FakeLogLine["level"]) =>
    (event: string, fields: Readonly<Record<string, unknown>> = {}) => {
      logLines.push({ level, event, fields });
    };
  return {
    job_id: options.job_id ?? "00000000-0000-7000-8000-000000000000",
    params: options.params,
    ...(options.modelSeries === undefined ? {} : { modelSeries: options.modelSeries }),
    ...(options.buildModel === undefined ? {} : { buildModel: options.buildModel }),
    ...(options.readModelRender === undefined ? {} : { readModelRender: options.readModelRender }),
    progressCalls,
    logLines,
    async readInput(role, index = 0) {
      const item = options.inputs?.[role]?.[index];
      if (item === undefined) throw new Error(`Fake context: no input ${role}[${index}]`);
      return withDigest(item);
    },
    async readOptionalInput(role, index = 0): Promise<InputItem | null> {
      const item = options.inputs?.[role]?.[index];
      return item === undefined ? null : withDigest(item);
    },
    // As the engine: evidence that is not there (never given, or cleaned up after the retention setting) ends the Job with
    // EVIDENCE_EXPIRED, not retried (ADR-0018 §2). The bytes are a copy, so a test's buffer cannot be changed.
    async readEvidence(id) {
      const evidence = options.evidence?.find((e) => e.id === id);
      if (evidence === undefined) throw new GameFailure("EVIDENCE_EXPIRED", `evidence ${id}`);
      return { id: evidence.id, media_type: evidence.media_type, content: Uint8Array.from(evidence.content) };
    },
    async readAudioEvidence(id) {
      const evidence = options.audio_evidence?.find((e) => e.id === id);
      if (evidence === undefined) throw new GameFailure("EVIDENCE_EXPIRED", `audio evidence ${id}`);
      return { id: evidence.id, media_type: evidence.media_type, content: Uint8Array.from(evidence.content) };
    },
    async compute<I, O>(task: ComputeTask<I, O>, input: I): Promise<O> {
      if (options.compute === undefined) throw new Error(`Fake context: no compute runner for task ${task.id}`);
      return (await options.compute(task as ComputeTask<unknown, unknown>, input)) as O;
    },
    async progress(done, total) {
      progressCalls.push({ done, total });
    },
    now: () => new Date(now.getTime()),
    seed: () => options.seed ?? 1,
    fail(code, detail) {
      throw new GameFailure(code, detail);
    },
    log: { info: log("info"), warn: log("warn"), error: log("error") },
  };
}

/** A child the fake orchestration recorded. */
export interface FakeSubmittedChild {
  readonly callKey: string;
  readonly type: string;
  readonly params: Readonly<Record<string, unknown>>;
  readonly required: boolean;
}

export interface FakeOrchestrationOptions<P> extends FakeContextOptions<P> {
  /** What `audioModelProblems` answers (default: the frozen model can serve everything). */
  readonly audio_model_problems?: (needs: AudioModelNeeds, model?: string) => readonly string[];
  /**
   * How each submitted child ends: an outcome per call key, or a function playing the child (e.g. running the
   * child type's own `execute` with a fake context). A missing outcome makes `awaitChildren` throw.
   */
  readonly children?:
    | Readonly<Record<string, ChildOutcome>>
    | ((child: FakeSubmittedChild) => ChildOutcome | Promise<ChildOutcome>);
}

export interface FakeOrchestrationContext<P> extends FakeContext<P>, OrchestrationContext<P> {
  /** Names of the steps run, in order. */
  readonly steps: readonly string[];
  readonly submitted: readonly FakeSubmittedChild[];
}

export function createFakeOrchestrationContext<P>(options: FakeOrchestrationOptions<P>): FakeOrchestrationContext<P> {
  const base = createFakeContext(options);
  const steps: string[] = [];
  const submitted: FakeSubmittedChild[] = [];
  const outcomeOf = async (callKey: string): Promise<ChildOutcome> => {
    const child = submitted.find((c) => c.callKey === callKey);
    if (child === undefined) throw new Error(`Fake orchestration: no child was submitted under ${callKey}`);
    const given = typeof options.children === "function" ? await options.children(child) : options.children?.[callKey];
    if (given === undefined) throw new Error(`Fake orchestration: no outcome given for child ${callKey}`);
    return given;
  };
  return {
    ...base,
    steps,
    submitted,
    audioModelProblems: (needs, model) => options.audio_model_problems?.(needs, model) ?? [],
    async step(name, work) {
      steps.push(name);
      return work();
    },
    async submitChild(callKey, type, params, submitOptions) {
      if (submitted.some((c) => c.callKey === callKey))
        throw new Error(`Fake orchestration: call key ${callKey} submitted twice`);
      submitted.push({ callKey, type, params, required: submitOptions.required });
    },
    async awaitChildren(callKeys): Promise<ChildrenOutcome> {
      const children: Record<string, ChildOutcome> = {};
      for (const callKey of callKeys) {
        const outcome = await outcomeOf(callKey);
        const child = submitted.find((c) => c.callKey === callKey);
        // As in the engine: a required child that did not succeed ends the attempt (JOB_CHILD_FAILED); the code after
        // the wait never runs.
        if (child?.required === true && outcome.state !== "SUCCEEDED")
          throw new GameFailure("JOB_CHILD_FAILED", `${callKey}: ${outcome.code}`);
        children[callKey] = outcome;
      }
      return { kind: "DONE", children };
    },
  };
}
