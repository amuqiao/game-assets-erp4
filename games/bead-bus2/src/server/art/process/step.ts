// 工序（B2-0005 §4.3，ADR-0027 §9）：加工工艺调用的一小步，普通函数（不登记），旁边写身份与性质常量（key、版本、是否随机、
// 是否认落点），供报告与种子标签用。每一步都要守的约束由 `checkStep` 核对：不改尺寸、不改空格（不填也不挖）、颜色数不超
// 尺寸上限（原图已超的不再增加）、给了落点只改落点里的格。改到外面即缺陷（`RegistryContractError`，带工艺身份与工序名）。
import { RegistryContractError } from "@erp4/sdk";
import { EMPTY_CELL } from "../../../shared/palette.ts";
import type { SplitMix64 } from "../../../shared/random.ts";
import type { Grid } from "../image.ts";
import type { ArtSize } from "../sizes.ts";

/** 一道工序对一张网格的结果：新网格、改了几格、一句说明（进报告）；做不了时原样返回、改动 0。 */
export interface ProcessOutcome {
  readonly grid: Grid;
  readonly changed: number;
  readonly note: string;
}

/**
 * 回环的落点（R65）：画面损失里差得最多的一段可选色对应的格（按静态剥层的进度分段，铺满的画就是几行）。给了落点的
 * 工序只改落点里的格（回环核对，改到外面即缺陷），挑目标时也按落点里的格数排。
 */
export interface ProcessFocus {
  /** 第几段（0 起，开局在前）。 */
  readonly band: number;
  /** 每格是否在落点里（按格编号）。 */
  readonly cells: Uint8Array;
}

/** 工序的入参：网格、尺寸与可选的落点。 */
export interface StepInput {
  readonly grid: Grid;
  readonly size: ArtSize;
  readonly focus?: ProcessFocus;
}

/** 工序的上下文：随机数（固定段各步共用一条流，回环每次尝试一条）。 */
export interface StepContext {
  readonly rng: SplitMix64;
}

/** 一道工序：身份与性质常量 + 普通函数 `apply`。 */
export interface Step {
  readonly key: string;
  /** 行为变了即 +1（用到它的工艺同时 +1）。 */
  readonly version: number;
  readonly title: string;
  /** 是否用随机数（固定段里有随机工序的工艺按种子出多个变体）。 */
  readonly variable: boolean;
  /** 是否认落点（不认的工序回环只在不给落点时试）。 */
  readonly focusable: boolean;
  apply(input: StepInput, ctx: StepContext): ProcessOutcome;
}

const colorCount = (grid: Grid): number => new Set(grid.rows.join("").replaceAll(EMPTY_CELL, "")).size;

/** 一张网格变成另一张时违反的约束（英文条目）；工艺的交付也用它核对（不给落点）。 */
export function gridProblems(input: StepInput, output: { readonly grid: Grid }): string[] {
  const { grid } = input;
  const out = output.grid;
  if (out.width !== grid.width || out.height !== grid.height)
    return [`grid size changed from ${grid.width}x${grid.height} to ${out.width}x${out.height}`];
  if (out.rows.length !== out.height || out.rows.some((row) => row.length !== out.width))
    return ["rows do not match the grid size"];
  const problems: string[] = [];
  let emptyChanged = 0;
  let outside = 0;
  for (let y = 0; y < grid.height; y++)
    for (let x = 0; x < grid.width; x++) {
      const before = (grid.rows[y] as string)[x];
      const after = (out.rows[y] as string)[x];
      if (before === after) continue;
      if (before === EMPTY_CELL || after === EMPTY_CELL) emptyChanged++;
      if (input.focus !== undefined && input.focus.cells[y * grid.width + x] !== 1) outside++;
    }
  if (emptyChanged > 0) problems.push(`${emptyChanged} empty cells filled or emptied`);
  if (outside > 0) problems.push(`${outside} cells changed outside the focus`);
  const limit = Math.max(input.size.colors.max, colorCount(grid));
  if (colorCount(out) > limit) problems.push(`${colorCount(out)} colors exceed the limit ${limit}`);
  return problems;
}

/** 每一步之后核对（`fixedSteps` 与回环都调）：违反即抛 `RegistryContractError`。 */
export function checkStep(craft: string, step: Step, input: StepInput, outcome: ProcessOutcome): void {
  const problems = gridProblems(input, outcome);
  if (problems.length > 0)
    throw new RegistryContractError(
      craft,
      "INVARIANT_VIOLATED",
      problems.map((p) => `step ${step.key}@${step.version}: ${p}`),
    );
}

/** 落点里有几格属于这些格。 */
export const inFocus = (cells: readonly number[], focus: ProcessFocus | undefined): number[] =>
  focus === undefined ? [...cells] : cells.filter((p) => focus.cells[p] === 1);
