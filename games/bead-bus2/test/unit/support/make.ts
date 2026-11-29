// 测试辅助：出关编排在 SDK 的编排夹具里跑（B2-0006）。画作夹具 → 画作件输入；子 Job 由 `playChild` 在本进程里执行
// （search / measure 的 Job 执行体 + 真实的任务函数），可以按调用键改写结果或让它失败，模拟精测不命中、子 Job 失败。
import { readFileSync } from "node:fs";
import type { ChildOutcome, ComputeTask, InputItem, ProductionOutput, z } from "@erp4/sdk";
import { createFakeContext, createFakeOrchestrationContext, type FakeSubmittedChild } from "@erp4/sdk/testing";
import { levelMake, levelMeasure, levelSearch } from "../../../module.ts";
import { artworkAttributes, artworkPng, LevelMakeParams, PNG_MEDIA_TYPE } from "../../../src/server/index.ts";
import { measureLevel, searchSeeds } from "../../../src/server/search/tasks.ts";
import { curveRowByKey } from "../../../src/shared/index.ts";

export interface Art {
  readonly name: string;
  readonly row: string;
  readonly width: number;
  readonly height: number;
  readonly rows: readonly string[];
}

export const ARTS = JSON.parse(
  readFileSync(new URL("../../fixtures/artworks/samples.json", import.meta.url), "utf8"),
) as Art[];

export const artOf = (name: string, row: string): Art => {
  const art = ARTS.find((a) => a.name === name && a.row === row);
  if (art === undefined) throw new Error(`no sample artwork ${name}/${row}`);
  return art;
};

/** 夹具画作做成画作件（PNG 原件 + 属性，与画作 Job 落件同形）。 */
export function artworkInput(art: Art, title = art.name): InputItem {
  const grid = { width: art.width, height: art.height, rows: [...art.rows] };
  return {
    item_id: `artwork-${art.name}-${art.row}`,
    product: "artwork",
    attributes: artworkAttributes(title, curveRowByKey(art.row), grid),
    content: artworkPng(grid),
    media_type: PNG_MEDIA_TYPE,
  };
}

const TASKS: Record<string, (input: never) => unknown> = { searchSeeds, measureLevel };

/** 在本进程里按任务的 `export` 调真实的任务函数。 */
export async function computeInProcess(task: ComputeTask<unknown, unknown>, input: unknown): Promise<unknown> {
  const run = TASKS[task.export];
  if (run === undefined) throw new Error(`no task function ${task.export}`);
  return run(input as never);
}

/** 执行一个子 Job（真实的叶子执行体），返回成功结局。 */
export async function playChild(child: FakeSubmittedChild): Promise<ChildOutcome> {
  const job =
    child.type === "bead_bus2.level_search"
      ? levelSearch
      : child.type === "bead_bus2.level_measure"
        ? levelMeasure
        : null;
  if (job === null || job.kind !== "PLAIN" || job.execution !== "LEAF")
    throw new Error(`unexpected child ${child.type}`);
  const params = job.params.parse(child.params);
  const ctx = createFakeContext({ params, compute: computeInProcess });
  const result = await job.execute(ctx as never, params as never);
  return { state: "SUCCEEDED", job_id: `job-${child.callKey}`, result: job.result.parse(result) };
}

/** 平台加给产件 Job 的保留参数 `target_grade`（游戏参数不声明）。 */
type MakeParams = z.input<typeof LevelMakeParams> & { readonly target_grade?: string };

export interface MakeRun {
  readonly output: ProductionOutput;
  readonly steps: readonly string[];
  readonly submitted: readonly FakeSubmittedChild[];
  readonly progress: readonly { done: number; total: number }[];
}

/**
 * 在编排夹具里跑出关；`children` 默认真实执行，可以包一层改写结果。失败时抛出的 `GameFailure` 原样冒出。
 * 步骤结果像检查点一样经过 JSON；`submitted` 在失败时从 `onSubmitted` 拿。
 */
export async function runMake(
  raw: Omit<MakeParams, "artwork">,
  art: InputItem,
  options: {
    readonly children?: (child: FakeSubmittedChild) => ChildOutcome | Promise<ChildOutcome>;
    readonly seed?: number;
    readonly onSubmitted?: (submitted: readonly FakeSubmittedChild[]) => void;
  } = {},
): Promise<MakeRun> {
  if (levelMake.kind !== "PRODUCTION" || levelMake.execution !== "ORCHESTRATED") throw new Error("level_make");
  const { target_grade, ...own } = raw;
  const parsed = LevelMakeParams.parse({ ...own, artwork: art.item_id });
  const params = { ...parsed, ...(target_grade === undefined ? {} : { target_grade }) };
  const ctx = createFakeOrchestrationContext({
    params,
    inputs: { artwork: [art] },
    ...(options.seed === undefined ? {} : { seed: options.seed }),
    children: options.children ?? playChild,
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
