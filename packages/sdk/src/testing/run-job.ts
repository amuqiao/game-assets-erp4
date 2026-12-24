// `runJob`（ADR-0027 §7）：在进程内按游戏声明执行一个 Job 类型，模拟引擎的语义，不碰数据库与真实时间。它是引擎语义的
// 第二份实现（SDK 不能依赖 `packages/jobs` 与平台模块），逐条对应 ADR-0027 §7 的对照表，差异由
// `apps/server/test/integration/example-game.test.ts` 的对照测试约束：
//
// - 参数受理与开跑各解析一次，中间经 jsonb（键序重排）；两次结果不同即失败（default 不幂等）。
// - PRODUCTION 类型按 `productionParams` 解析（平台保留键 `preference`、`target_grade`），按参数里的件 id 读输入。
// - 编排步骤与 `compute` 的结果是检查点：须是纯 JSON。`compute` 按 `task.file` 动态导入，输入按 `transfer` 移交缓冲。
// - 子类型须在 `child_types` 里；同游戏的 PLAIN / COMPOSITE 子 Job 递归真实执行；其余（平台类型、PRODUCTION、BATCH）
//   必须由测试给替身，缺替身即失败；必需子 Job 失败抛 `JOB_CHILD_FAILED`；子结果存 jsonb。
// - 不模拟：截止时间、关树与取消、叶子按 `retry.on` 自动重试、`JOB_CHILD_MISMATCH`、批量选交、建件与排序。
//   子 Job 在 `awaitChildren` 时才执行（引擎里它们提交后就开跑；未被等待的子 Job 夹具不执行）。
//
// 设计参考：Temporal `TestWorkflowEnvironment` 的活动 / 子工作流替身（测试按类型登记、未登记即失败）与 DBOS 的
// 步骤检查点（步骤结果落库后重放时从库里读回，所以结果必须能序列化往返）。
import type { z } from "zod";
import type {
  AudioModelNeeds,
  ChildOutcome,
  ChildrenOutcome,
  ComputeTask,
  Evidence,
  GameContext,
  InputItem,
} from "../context.ts";
import { GameFailure, isGameFailure } from "../errors.ts";
import type { GameDeclaration } from "../game.ts";
import type { ProductionJobDeclaration, ProductionOutput } from "../jobs.ts";
import { attachedInputRoles, batchParams, compositeInputRoles, productionParams } from "../platform-params.ts";
import { createFakeContext, type FakeContext } from "./fake-context.ts";
import { type TestInputItem, withDigest } from "./inputs.ts";
import { pureJsonProblem, seedOfJobId, throughJsonb } from "./json.ts";

type AnyJob = GameDeclaration["jobs"][number];
type Params = Record<string, unknown>;

/** 子 Job 的一次提交（`path` 是从根起以 `/` 连接的调用键，根的直接子 Job 的 path 就是它的调用键）。 */
export interface ChildCall {
  readonly path: string;
  readonly callKey: string;
  readonly type: string;
  /** 受理后的参数（已经 jsonb）。 */
  readonly params: Readonly<Params>;
  readonly required: boolean;
}

/** 替身怎样结束：给出结果（及这个结果引用的证据字节），或以某个错误码失败。 */
export type StubOutcome =
  | { readonly result: unknown; readonly evidence?: readonly Evidence[]; readonly audio_evidence?: readonly Evidence[] }
  | { readonly failed: string; readonly retryable?: boolean };

/** 平台类型或 PRODUCTION 类型的子 Job 的替身；按类型给。 */
export type ChildStub = (call: ChildCall) => StubOutcome | Promise<StubOutcome>;

/**
 * 按调用键改写子 Job 的结果（子 Job 照常执行后改写；`call` 只供读取，据此区分哪个子 Job）或让它失败；没有改写子 Job
 * 参数的口子（与引擎不同形）。
 */
export type ChildOverride =
  | { readonly fail: string; readonly retryable?: boolean }
  | { readonly rewrite: (result: unknown, call: ChildCall) => unknown };

/** 改写表：按调用键（path）给，或给一个按调用决定的函数（返回 undefined 表示不改）。 */
export type ChildOverrides = Readonly<Record<string, ChildOverride>> | ((call: ChildCall) => ChildOverride | undefined);

export interface ComputeInfo {
  readonly jobType: string;
  readonly path: string;
  readonly task: ComputeTask<unknown, unknown>;
  readonly output: unknown;
}

export interface RunJobOptions {
  /** 仅为声明了受信建模器的生产类型绑定固定替身。 */
  readonly modelSeries?: GameContext<unknown>["modelSeries"];
  readonly buildModel?: GameContext<unknown>["buildModel"];
  /** 仅为声明了三维出图用途的生产类型绑定固定替身。 */
  readonly readModelRender?: GameContext<unknown>["readModelRender"];
  /**
   * 根 Job（PRODUCTION）的输入件，按来源角色；按参数里绑定的件 id 取。随附输入（`<输入角色>.<来源角色>`，ADR-0042 §6）
   * 按给出的顺序取（它们是输入件的来源，不在参数里）。摘要由内容算出。
   */
  readonly inputs?: Readonly<Record<string, readonly TestInputItem[]>>;
  /** 根 Job 起步时就有的证据；替身给出的证据在运行中加入。 */
  readonly evidence?: readonly Evidence[];
  /** 同 `evidence`，音频证据（`ctx.readAudioEvidence`）。 */
  readonly audio_evidence?: readonly Evidence[];
  /** 编排里 `ctx.audioModelProblems` 的回答；默认冻结的模型什么都能服务。 */
  readonly audio_model_problems?: (needs: AudioModelNeeds, model?: string) => readonly string[];
  readonly job_id?: string;
  /** RFC 3339；默认 2026-01-01T00:00:00Z。 */
  readonly now?: string;
  /** 根 Job 的 `ctx.seed()`；默认由 Job id 得出，同引擎。 */
  readonly seed?: number;
  /** 替身，按子 Job 类型。 */
  readonly stubs?: Readonly<Record<string, ChildStub>>;
  /** 按调用键（path）改写子 Job 结果或让它失败。 */
  readonly overrides?: ChildOverrides;
  /** 观察口：失败时也能看到已提交的子 Job 与 compute 的原始输出；只观察，不改变执行。 */
  readonly observe?: {
    readonly submitted?: (call: ChildCall) => void;
    readonly computed?: (info: ComputeInfo) => void;
    /** 子 Job 开始结算（真实执行或替身）与结束（结局，或抛出的非 `GameFailure` 错误），按执行顺序；用来计时。 */
    readonly childStarted?: (call: ChildCall) => void;
    readonly childEnded?: (
      call: ChildCall,
      end: { readonly outcome: ChildOutcome } | { readonly error: unknown },
    ) => void;
  };
}

export interface JobRun {
  readonly type: string;
  /** 游戏代码看到的参数（解析两次后）。 */
  readonly params: Readonly<Params>;
  /** PRODUCTION：游戏返回的产出；其他类型为 null。 */
  readonly output: ProductionOutput | null;
  /** 其他类型：按 `result` 解析后的结果（经 jsonb 存取）；PRODUCTION 为 undefined。 */
  readonly result: unknown;
  /** 根 Job 的步骤名，按执行顺序（含编排里 `compute` 的 `compute:<任务 id>`）。 */
  readonly steps: readonly string[];
  readonly progress: readonly { readonly done: number; readonly total: number }[];
  /** 根 Job 直接提交的子 Job，按提交顺序。 */
  readonly submitted: readonly ChildCall[];
  /** 真实执行过的游戏 Job 类型（根与递归执行的子 Job；替身不计），去重后按字典序。 */
  readonly executed: readonly string[];
}

export interface ProductionRun extends JobRun {
  readonly output: ProductionOutput;
}

interface RunState {
  readonly game: GameDeclaration;
  readonly options: RunJobOptions;
  readonly evidence: Evidence[];
  readonly audioEvidence: Evidence[];
  readonly executed: Set<string>;
}

interface Execution {
  readonly value: unknown;
  readonly params: Params;
  readonly steps: readonly string[];
  readonly progress: JobRun["progress"];
  readonly submitted: readonly ChildCall[];
}

const ROOT_JOB_ID = "00000000-0000-7000-8000-000000000000";

function declarationOf(game: GameDeclaration, type: string): AnyJob {
  const found = game.jobs.find((j) => j.type === type);
  if (found === undefined) throw new Error(`Game ${game.id} declares no Job type ${type}`);
  return found;
}

/** 受理时解析参数用的 schema：生产类型带平台保留键，批量类型带条目类型的平台参数。 */
function paramsSchemaOf(game: GameDeclaration, job: AnyJob): z.ZodObject {
  if (job.kind === "PRODUCTION") return productionParams(job, game.products);
  if (job.kind === "BATCH") {
    const entry = declarationOf(game, job.entry_type);
    if (entry.kind !== "PRODUCTION") throw new Error(`Batch ${job.type}: entry type ${entry.type} is not PRODUCTION`);
    return batchParams(job, entry, game.products);
  }
  return job.params;
}

/** 参数受理：解析一次并存进 jsonb（`admission.ts`）。 */
function admit(game: GameDeclaration, job: AnyJob, raw: unknown): Params {
  return throughJsonb(paramsSchemaOf(game, job).parse(raw)) as Params;
}

/** 开跑：把存下的参数再解析一次（`runtime.ts`）；与受理的结果不同说明解析不幂等（如 default 取了易变值）。 */
function start(game: GameDeclaration, job: AnyJob, stored: Params): Params {
  const params = paramsSchemaOf(game, job).parse(stored) as Params;
  const again = throughJsonb(params);
  if (JSON.stringify(again) !== JSON.stringify(stored))
    throw new Error(
      `Job ${job.type}: parsing its parameters twice gives different values (a non-idempotent default or transform): ` +
        `${JSON.stringify(stored)} then ${JSON.stringify(again)}`,
    );
  return params;
}

/**
 * 生产类型读输入：按参数里绑定的件 id 取（`modules/production/domain/inputs.ts` 的口径）；随附输入按测试给的顺序取
 * （`attachedInputRoles`，引擎在受理时按来源顺序并入）。
 */
function inputReaders(state: RunState, job: AnyJob, params: Params, enabled: boolean) {
  const product = job.kind === "PRODUCTION" ? state.game.products.find((p) => p.id === job.product) : undefined;
  const roles =
    job.kind === "COMPOSITE"
      ? compositeInputRoles(job.params).map((r) => r.role)
      : enabled && job.kind === "PRODUCTION"
        ? (job.inputs ?? [])
        : [];
  const boundParams = structuredClone(params);
  const attached = enabled && job.kind === "PRODUCTION" ? attachedInputRoles(state.game.products, job.params) : [];
  const indexed = (role: string, many: boolean, index: number | undefined) => {
    if (!many && index !== undefined && index !== 0)
      throw new Error(`Input role ${role} holds one item; it takes no index`);
    if (many && index === undefined) throw new Error(`Input role ${role} holds several items; give an index`);
    return index ?? 0;
  };
  // 副本：compute 的 transfer 会让缓冲失效，不能波及测试给的原件。
  const copy = (item: TestInputItem): InputItem =>
    withDigest({ ...item, attributes: structuredClone(item.attributes), content: Uint8Array.from(item.content) });
  const read = (role: string, index: number | undefined): InputItem | null => {
    const extra = attached.find((a) => a.role === role);
    if (extra !== undefined) {
      if (params[extra.parameter] === undefined || params[extra.parameter] === null) return null;
      const item = state.options.inputs?.[role]?.[indexed(role, extra.many, index)];
      return item === undefined ? null : copy(item);
    }
    if (!roles.includes(role)) throw new Error(`"${role}" is not an input role: ${job.type} reads no such input`);
    const many = product?.sources?.find((s) => s.role === role)?.many !== undefined;
    const at = indexed(role, many, index);
    const bound = boundParams[role];
    const ids = bound === undefined || bound === null ? [] : many ? (bound as string[]) : [bound as string];
    const id = ids[at];
    if (id === undefined) return null;
    const item = state.options.inputs?.[role]?.find((i) => i.item_id === id);
    if (item === undefined) throw new GameFailure("JOB_INPUT_MISSING", `${role}: ${id}`);
    return copy(item);
  };
  return {
    readInput: async (role: string, index?: number): Promise<InputItem> => {
      const item = read(role, index);
      if (item === null) throw new Error(`readInput(${role}${index === undefined ? "" : `, ${index}`}): not bound`);
      return item;
    },
    readOptionalInput: async (role: string, index?: number): Promise<InputItem | null> => read(role, index),
  };
}

/** `ctx.compute`：线程池的进程内版（`compute-runner.ts`）：输入与结果都经结构化克隆，`transfer` 的缓冲随之失效。 */
function computeIn(state: RunState, job: AnyJob, path: string, checkpoint: boolean) {
  return async (task: ComputeTask<unknown, unknown>, input: unknown): Promise<unknown> => {
    const transfer = task.transfer?.(input) ?? [];
    const cloned = structuredClone(input, transfer.length === 0 ? undefined : { transfer: [...transfer] });
    const loaded = (await import(task.file)) as Record<string, unknown>;
    const run = loaded[task.export];
    if (typeof run !== "function") throw new Error(`No handler function ${task.export} exported from ${task.file}`);
    const output = structuredClone(await run(cloned));
    state.options.observe?.computed?.({ jobType: job.type, path, task, output });
    if (checkpoint) {
      const problem = pureJsonProblem(output);
      if (problem !== undefined)
        throw new Error(`compute:${task.id} result of ${job.type} is not pure JSON (it is a checkpoint): ${problem}`);
    }
    return output;
  };
}

async function execute(
  state: RunState,
  job: AnyJob,
  stored: Params,
  path: string,
  root: { readonly jobId: string; readonly seed: number | undefined; readonly isRoot: boolean },
): Promise<Execution> {
  if (job.kind === "BATCH")
    throw new Error(`${job.type} is a BATCH type: runJob does not run batches (describeJobContract checks plan())`);
  state.executed.add(job.type);
  const params = start(state.game, job, stored);
  const orchestrated = job.execution === "ORCHESTRATED";
  const base: FakeContext<Params> = createFakeContext({
    params,
    ...(job.kind === "PRODUCTION" &&
    job.model_builder !== undefined &&
    !job.model_builder.bake &&
    !job.model_builder.series &&
    state.options.buildModel !== undefined
      ? { buildModel: state.options.buildModel }
      : {}),
    ...(job.kind === "PRODUCTION" &&
    (job.model_render_source === true || job.model_builder?.bake !== undefined) &&
    state.options.readModelRender !== undefined
      ? { readModelRender: state.options.readModelRender }
      : {}),
    ...(job.kind === "PRODUCTION" && job.model_builder?.series && state.options.modelSeries
      ? { modelSeries: state.options.modelSeries }
      : {}),
    job_id: root.jobId,
    evidence: state.evidence,
    audio_evidence: state.audioEvidence,
    seed: root.seed ?? seedOfJobId(root.jobId),
    ...(state.options.now === undefined ? {} : { now: state.options.now }),
    compute: computeIn(state, job, path, orchestrated),
  });
  const readers = inputReaders(state, job, params, root.isRoot);
  const steps: string[] = [];
  const submitted: ChildCall[] = [];
  let value: unknown;
  if (job.execution === "LEAF") {
    value = await job.execute({ ...base, ...readers } as never, params as never);
  } else {
    const children = new Map<string, { call: ChildCall; outcome?: Promise<ChildOutcome> }>();
    const settle = (call: ChildCall) => settleChild(state, call);
    const checkpoint = async <T>(name: string, work: () => Promise<T>): Promise<T> => {
      steps.push(name);
      const result = await work();
      const problem = pureJsonProblem(result);
      if (problem !== undefined)
        throw new Error(`Step "${name}" of ${job.type} returned a value that is not pure JSON: ${problem}`);
      return result;
    };
    const ctx = {
      ...base,
      ...readers,
      step: checkpoint,
      audioModelProblems: (needs: AudioModelNeeds, model?: string) =>
        state.options.audio_model_problems?.(needs, model) ?? [],
      // 编排里的 compute 是一个步骤（`runtime.ts`：`step("compute:<id>")`）：结果是检查点。
      compute: <I, O>(task: ComputeTask<I, O>, input: I) =>
        checkpoint(`compute:${task.id}`, () => base.compute(task, input)),
      async submitChild(
        callKey: string,
        type: string,
        raw: Readonly<Params>,
        options: { readonly required: boolean },
      ): Promise<void> {
        if (!job.child_types.includes(type)) throw new Error(`${type} is not a child type of ${job.type}`);
        if (children.has(callKey)) throw new Error(`Call key ${callKey} was submitted twice in ${job.type}`);
        const declared = state.game.jobs.find((j) => j.type === type);
        const real = declared !== undefined && (declared.kind === "PLAIN" || declared.kind === "COMPOSITE");
        if (!real && state.options.stubs?.[type] === undefined)
          throw new Error(
            `Child ${callKey} of ${job.type}: no stub for ${type} (platform types and PRODUCTION children need one in options.stubs)`,
          );
        const params = declared === undefined ? (throughJsonb(raw) as Params) : admit(state.game, declared, raw);
        const call: ChildCall = {
          path: path === "" ? callKey : `${path}/${callKey}`,
          callKey,
          type,
          params,
          required: options.required,
        };
        children.set(callKey, { call });
        submitted.push(call);
        state.options.observe?.submitted?.(call);
      },
      async awaitChildren(callKeys: readonly string[]): Promise<ChildrenOutcome> {
        const outcomes: Record<string, ChildOutcome> = {};
        for (const callKey of callKeys) {
          const child = children.get(callKey);
          if (child === undefined) throw new Error(`No child was submitted under ${callKey} in ${job.type}`);
          child.outcome ??= settle(child.call);
          const outcome = await child.outcome;
          // 必需子 Job 没成功即结束本次尝试，等待之后的游戏代码不再执行（`runtime.ts`）。
          if (child.call.required && outcome.state !== "SUCCEEDED") throw new GameFailure("JOB_CHILD_FAILED", callKey);
          outcomes[callKey] = outcome;
        }
        return { kind: "DONE", children: outcomes };
      },
    };
    value = await job.run(ctx as never, params as never);
    if (job.kind === "PRODUCTION" && typeof value === "function")
      value = await value(computeIn(state, job, path, false));
  }
  if (job.kind === "PRODUCTION") return { value, params, steps, progress: base.progressCalls, submitted };
  const parsed = job.result.safeParse(value);
  if (!parsed.success) throw new Error(`Result of ${job.type} does not match its schema: ${parsed.error.message}`);
  return { value: throughJsonb(parsed.data), params, steps, progress: base.progressCalls, submitted };
}

async function settleChild(state: RunState, call: ChildCall): Promise<ChildOutcome> {
  state.options.observe?.childStarted?.(call);
  try {
    const outcome = await settleChildOutcome(state, call);
    state.options.observe?.childEnded?.(call, { outcome });
    return outcome;
  } catch (error) {
    state.options.observe?.childEnded?.(call, { error });
    throw error;
  }
}

/**
 * 子 Job 失败时父看到的 `retryable`：测试明说的优先；否则取游戏自己声明的该错误码的 `retryable`；两者都没有（平台错误码，
 * 本包不认识注册表）按可重试，与大多数平台失败码一致。
 */
function failedOutcome(state: RunState, job_id: string, code: string, retryable: boolean | undefined): ChildOutcome {
  const declared = state.game.errors?.find((e) => e.code === code)?.retryable;
  return { state: "FAILED", job_id, code, retryable: retryable ?? declared ?? true };
}

async function settleChildOutcome(state: RunState, call: ChildCall): Promise<ChildOutcome> {
  const job_id = `child:${call.path}`;
  const table = state.options.overrides;
  const override = typeof table === "function" ? table(call) : table?.[call.path];
  if (override !== undefined && "fail" in override)
    return failedOutcome(state, job_id, override.fail, override.retryable);
  let result: unknown;
  const stub = state.options.stubs?.[call.type];
  try {
    if (stub !== undefined) {
      const outcome = await stub(call);
      if ("failed" in outcome) return failedOutcome(state, job_id, outcome.failed, outcome.retryable);
      state.evidence.push(...(outcome.evidence ?? []));
      state.audioEvidence.push(...(outcome.audio_evidence ?? []));
      result = throughJsonb(outcome.result);
    } else {
      const job = declarationOf(state.game, call.type);
      const run = await execute(state, job, call.params, call.path, { jobId: job_id, seed: undefined, isRoot: false });
      result = run.value;
    }
  } catch (error) {
    if (!isGameFailure(error)) throw error;
    return failedOutcome(state, job_id, error.code, undefined);
  }
  if (override !== undefined && "rewrite" in override)
    result = throughJsonb(override.rewrite(structuredClone(result), call));
  return { state: "SUCCEEDED", job_id, result };
}

/** 在进程内按引擎语义执行一个游戏 Job 类型；失败时抛出（`GameFailure` 原样冒出，与引擎结束 Job 的错误码对应）。 */
export async function runJob(
  game: GameDeclaration,
  type: string,
  params: unknown,
  options: RunJobOptions = {},
): Promise<JobRun> {
  const job = declarationOf(game, type);
  const state: RunState = {
    game,
    options,
    evidence: [...(options.evidence ?? [])],
    audioEvidence: [...(options.audio_evidence ?? [])],
    executed: new Set(),
  };
  const stored = admit(game, job, params);
  for (const stubbed of Object.keys(options.stubs ?? {})) {
    const declared = game.jobs.find((j) => j.type === stubbed);
    if (declared !== undefined && (declared.kind === "PLAIN" || declared.kind === "COMPOSITE"))
      throw new Error(`A stub was given for ${stubbed}, which runJob runs for real`);
  }
  const run = await execute(state, job, stored, "", {
    jobId: options.job_id ?? ROOT_JOB_ID,
    seed: options.seed,
    isRoot: true,
  });
  const production = job.kind === "PRODUCTION";
  return {
    type,
    params: run.params,
    output: production ? (run.value as ProductionOutput) : null,
    result: production ? undefined : run.value,
    steps: run.steps,
    progress: run.progress,
    submitted: run.submitted,
    executed: [...state.executed].sort(),
  };
}

/** `runJob` 跑 PRODUCTION 类型，返回的产出有类型。 */
export async function runProduction(
  game: GameDeclaration,
  type: string,
  params: unknown,
  options: RunJobOptions = {},
): Promise<ProductionRun> {
  const job = declarationOf(game, type) as ProductionJobDeclaration;
  if (job.kind !== "PRODUCTION") throw new Error(`${type} is not a PRODUCTION type`);
  const run = await runJob(game, type, params, options);
  if (run.output === null) throw new Error(`${type} produced no output`);
  return run as ProductionRun;
}
