// 测试辅助：出关编排在 SDK 的编排夹具里跑（B2-0010）。预设尺寸夹具 → 画作件输入；子 Job 由 `playChild` 在本进程里执行
// （`level_build` / `level_measure` 的 Job 执行体 + 真实的任务函数），可以改写子 Job 参数里的停止规则（小评估上限让测试
// 快，根 Job 的参数与默认值不改）、
// 按调用键改写结果或让它失败，模拟精测不命中、构造失败、违反硬约束与子 Job 失败。
import type { ChildOutcome, ComputeTask, InputItem, ProductionOutput, z } from "@erp4/sdk";
import { createFakeContext, createFakeOrchestrationContext, type FakeSubmittedChild } from "@erp4/sdk/testing";
import { levelBuild, levelMake, levelMeasure } from "../../../module.ts";
import {
  artSizeByKey,
  artworkAttributes,
  artworkPng,
  type LevelMakeParams,
  PNG_MEDIA_TYPE,
} from "../../../src/server/index.ts";
import { buildCandidate, measureCandidate } from "../../../src/server/search/tasks.ts";
import type { SizeKey } from "../../../src/shared/index.ts";
import { presetGrid } from "./presets.ts";

/** 预设尺寸夹具做成画作件（PNG 原件 + 属性，与画作 Job 落件同形）。 */
export function artworkInput(size: SizeKey, title = presetGrid(size).name): InputItem {
  const source = presetGrid(size);
  const grid = { width: source.width, height: source.height, rows: [...source.rows] };
  return {
    item_id: `artwork-${size}`,
    product: "artwork",
    attributes: artworkAttributes({ title, size: artSizeByKey(size), source_kind: "generated" }, grid, 1),
    content: artworkPng(grid),
    media_type: PNG_MEDIA_TYPE,
  };
}

const TASKS: Record<string, (input: never) => unknown> = { buildCandidate, measureCandidate };

/** 在本进程里按任务的 `export` 调真实的任务函数。 */
export async function computeInProcess(task: ComputeTask<unknown, unknown>, input: unknown): Promise<unknown> {
  const run = TASKS[task.export];
  if (run === undefined) throw new Error(`no task function ${task.export}`);
  return run(input as never);
}

/** 小上限：每个候选 40 次评估（测试用；默认取难度模型）。 */
export const SMALL_STOP = { evaluations: 40 } as const;

/** 执行一个子 Job（真实的叶子执行体）；`stop` 改写 `level_build` 参数里生效配置的停止规则。 */
export function childPlayer(stop: { readonly evaluations?: number; readonly patience?: number } = SMALL_STOP) {
  return async (child: FakeSubmittedChild): Promise<ChildOutcome> => {
    const job =
      child.type === "bead_bus2.level_build"
        ? levelBuild
        : child.type === "bead_bus2.level_measure"
          ? levelMeasure
          : null;
    if (job === null || job.kind !== "PLAIN" || job.execution !== "LEAF")
      throw new Error(`unexpected child ${child.type}`);
    const config = child.params.config as { stop: object } | undefined;
    const raw =
      child.type === "bead_bus2.level_build" && config !== undefined
        ? { ...child.params, config: { ...config, stop: { ...config.stop, ...stop } } }
        : child.params;
    const params = job.params.parse(raw);
    const ctx = createFakeContext({ params, compute: computeInProcess });
    const result = await job.execute(ctx as never, params as never);
    return { state: "SUCCEEDED", job_id: `job-${child.callKey}`, result: job.result.parse(result) };
  };
}

/** 子 Job 照常执行后改写结果。 */
export const rewrite =
  (
    edit: (child: FakeSubmittedChild, result: Record<string, unknown>) => Record<string, unknown>,
    play = childPlayer(),
  ) =>
  async (child: FakeSubmittedChild): Promise<ChildOutcome> => {
    const outcome = await play(child);
    if (outcome.state !== "SUCCEEDED") return outcome;
    return { ...outcome, result: edit(child, structuredClone(outcome.result) as Record<string, unknown>) };
  };

export interface MakeRun {
  readonly output: ProductionOutput;
  readonly steps: readonly string[];
  readonly submitted: readonly FakeSubmittedChild[];
  readonly progress: readonly { done: number; total: number }[];
}

/**
 * 在编排夹具里跑出关；`children` 默认真实执行（小上限）。失败时抛出的 `GameFailure` 原样冒出；步骤结果像检查点一样
 * 经过 JSON；`submitted` 在失败时从 `onSubmitted` 拿。
 */
export async function runMake(
  raw: Omit<z.input<typeof LevelMakeParams>, "artwork">,
  art: InputItem,
  options: {
    readonly children?: (child: FakeSubmittedChild) => ChildOutcome | Promise<ChildOutcome>;
    readonly seed?: number;
    readonly onSubmitted?: (submitted: readonly FakeSubmittedChild[]) => void;
  } = {},
): Promise<MakeRun> {
  if (levelMake.kind !== "PRODUCTION" || levelMake.execution !== "ORCHESTRATED") throw new Error("level_make");
  const params = levelMake.params.parse({ ...raw, artwork: art.item_id });
  const ctx = createFakeOrchestrationContext({
    params,
    inputs: { artwork: [art] },
    ...(options.seed === undefined ? {} : { seed: options.seed }),
    children: options.children ?? childPlayer(),
  });
  const step = ctx.step.bind(ctx);
  ctx.step = async (name, work) => step(name, async () => JSON.parse(JSON.stringify(await work())));
  try {
    const output = await levelMake.run(ctx, params as never);
    return { output, steps: ctx.steps, submitted: ctx.submitted, progress: ctx.progressCalls };
  } finally {
    options.onSubmitted?.(ctx.submitted);
  }
}

const decoder = new TextDecoder();

export const contentOf = (output: ProductionOutput, i = 0) =>
  JSON.parse(decoder.decode(output.items[i]?.content.bytes)) as Record<string, unknown>;

// biome-ignore lint/suspicious/noExplicitAny: report blocks are read loosely; their shape is ReportDocument.
type LooseReport = { blocks: any[] };

export const reportOf = (output: ProductionOutput, i = 0) =>
  JSON.parse(decoder.decode(output.items[i]?.report?.bytes)) as LooseReport;
