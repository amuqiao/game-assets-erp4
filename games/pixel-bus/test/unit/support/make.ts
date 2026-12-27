// 测试辅助：出关编排在 `runJob` 里跑（B2-0010；ADR-0027 §7）。预设尺寸夹具 → 画作件输入；`level_build` /
// `level_measure` 子 Job 由夹具按声明递归真实执行（真实的任务函数、检查点纯 JSON、子结果经 jsonb），这里不再自带一份。
// 要控制耗时只用根 Job 的公开参数 `config.stop`（夹具不提供改写子 Job 参数的口子）。
import type { ProductionOutput, z } from "@erp4/sdk";
import {
  type ChildCall,
  type ChildOverrides,
  type RunJobOptions,
  runProduction,
  type TestInputItem,
} from "@erp4/sdk/testing";
import { type levelMake, pixelBusGame } from "../../../module.ts";
import { artSizeByKey, artworkAttributes, artworkPng, PNG_MEDIA_TYPE } from "../../../src/server/index.ts";
import type { Usage } from "../../../src/server/usage.ts";
import type { SizeKey } from "../../../src/shared/index.ts";
import { presetGrid } from "./presets.ts";

/** 预设尺寸夹具做成画作件（PNG 原件 + 属性，与画作 Job 落件同形）。 */
export function artworkInput(
  size: SizeKey,
  title = presetGrid(size).name,
  /** 要换掉夹具网格时给（须是该预设尺寸）。 */
  source: { readonly width: number; readonly height: number; readonly rows: readonly string[] } = presetGrid(size),
  usage: Usage = "production",
): TestInputItem {
  const grid = { width: source.width, height: source.height, rows: [...source.rows] };
  return {
    item_id: `artwork-${size}`,
    product: "artwork",
    attributes: artworkAttributes({ title, size: artSizeByKey(size), source_kind: "generated", usage }, grid, 1),
    content: artworkPng(grid),
    media_type: PNG_MEDIA_TYPE,
  };
}

/** 小上限：每个候选的评估次数由下方常量给出，写进根参数 `config.stop.evaluations`（默认取难度模型，测试里太慢）。 */
export const SMALL_EVALUATIONS = 8;

/** 子 Job 照常执行后改写结果；`edit` 读得到子 Job 的调用（类型、参数、调用键），改不了它的参数。 */
export const rewriting =
  (edit: (call: ChildCall, result: Record<string, unknown>) => Record<string, unknown>): ChildOverrides =>
  () => ({ rewrite: (result, call) => edit(call, result as Record<string, unknown>) });

export interface MakeRun {
  readonly output: ProductionOutput;
  readonly steps: readonly string[];
  readonly submitted: readonly ChildCall[];
  readonly progress: readonly { done: number; total: number }[];
}

type MakeParams = Omit<z.input<(typeof levelMake)["params"]>, "artwork">;

/**
 * 在 `runJob` 里跑出关。默认把 `config.stop.evaluations` 设为小上限（`smallStop: false` 用根参数原样）；失败时抛出的
 * `GameFailure` 原样冒出；`onSubmitted` 在失败时也能拿到已提交的子 Job。
 */
export async function runMake(
  raw: MakeParams,
  art: TestInputItem,
  options: {
    readonly overrides?: ChildOverrides;
    readonly seed?: number;
    readonly smallStop?: boolean;
    readonly onSubmitted?: (submitted: readonly ChildCall[]) => void;
    /** 观察口（计时、读 compute 的原始输出）；只观察。 */
    readonly observe?: Omit<NonNullable<RunJobOptions["observe"]>, "submitted">;
  } = {},
): Promise<MakeRun> {
  const config = raw.config as { stop?: { evaluations?: number } } | undefined;
  const small = options.smallStop !== false && config?.stop?.evaluations === undefined;
  const params = {
    ...raw,
    artwork: art.item_id,
    ...(small ? { config: { ...config, stop: { ...config?.stop, evaluations: SMALL_EVALUATIONS } } } : {}),
  };
  const submitted: ChildCall[] = [];
  try {
    const run = await runProduction(pixelBusGame, "pixel_bus.level_make", params, {
      inputs: { artwork: [art] },
      ...(options.seed === undefined ? {} : { seed: options.seed }),
      ...(options.overrides === undefined ? {} : { overrides: options.overrides }),
      observe: { ...options.observe, submitted: (call) => submitted.push(call) },
    });
    return { output: run.output, steps: run.steps, submitted: run.submitted, progress: run.progress };
  } finally {
    options.onSubmitted?.(submitted);
  }
}

const decoder = new TextDecoder();

export const contentOf = (output: ProductionOutput, i = 0) =>
  JSON.parse(decoder.decode(output.items[i]?.content.bytes)) as Record<string, unknown>;

// biome-ignore lint/suspicious/noExplicitAny: report blocks are read loosely; their shape is ReportDocument.
type LooseReport = { blocks: any[] };

export const reportOf = (output: ProductionOutput, i = 0) =>
  JSON.parse(decoder.decode(output.items[i]?.report?.bytes)) as LooseReport;
