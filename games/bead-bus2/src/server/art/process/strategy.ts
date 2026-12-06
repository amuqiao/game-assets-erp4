// 加工策略的形状与合同（B2-0005 §4.3，ADR-0027 §9 策略模板）：单独成文件，策略实现与登记表都引用它，互不成环。
// 合同的约束每次 `run` 都核对：不改尺寸、不改空格（不填也不挖）、颜色数不超尺寸上限（原图已超的不再增加）、给了落点
// 只改落点里的格。改到外面即缺陷（`RegistryContractError`）。
import { type RegistryEntry, strategyContract, z } from "@erp4/sdk";
import { EMPTY_CELL } from "../../../shared/palette.ts";
import { SplitMix64 } from "../../../shared/random.ts";
import type { Grid } from "../image.ts";
import { type ArtSize, artSizeByKey } from "../sizes.ts";

/** 一个策略对一张网格的结果：新网格、改了几格、一句说明（进报告）；做不了时原样返回、改动 0。 */
export interface ProcessOutcome {
  readonly grid: Grid;
  readonly changed: number;
  readonly note: string;
}

/**
 * 回环的落点（R65）：画面损失里差得最多的一段可选色对应的格（按静态剥层的进度分段，铺满的画就是几行）。给了落点的
 * 策略只改落点里的格（回环核对，改到外面即缺陷），挑目标时也按落点里的格数排。
 */
export interface ProcessFocus {
  /** 第几段（0 起，开局在前）。 */
  readonly band: number;
  /** 每格是否在落点里（按格编号）。 */
  readonly cells: Uint8Array;
}

/** 策略的入参：网格、尺寸与可选的落点。 */
export interface ProcessInput {
  readonly grid: Grid;
  readonly size: ArtSize;
  readonly focus?: ProcessFocus;
}

/** 策略的上下文：随机数（方案串里各步共用一条流，回环每次尝试一条）。 */
export interface ProcessContext {
  readonly rng: SplitMix64;
}

export interface ProcessStrategy extends RegistryEntry {
  /** 是否用随机数（用的话方案按种子出多个变体）。 */
  readonly variable: boolean;
  /** 是否认落点（不认的策略回环只在不给落点时试）。 */
  readonly focusable: boolean;
  apply(input: ProcessInput, ctx: ProcessContext): ProcessOutcome;
}

const GRID = z.strictObject({ width: z.int().min(1), height: z.int().min(1), rows: z.array(z.string()).readonly() });

const colorCount = (grid: Grid): number => new Set(grid.rows.join("").replaceAll(EMPTY_CELL, "")).size;

function processProblems(input: ProcessInput, output: ProcessOutcome): string[] {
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

/**
 * 合同示例：一张带断线、大块与空格的图（两个尺寸）。示例不给落点：不认落点的策略不会被给落点（回环保证），落点行为
 * 由各策略的专门测试覆盖。
 */
function exampleGrid(size: ArtSize): Grid {
  const rows: string[] = [];
  for (let y = 0; y < size.height; y++) {
    let row = "";
    for (let x = 0; x < size.width; x++) {
      if (size.composition === "SUBJECT" && (x < 2 || y < 2)) row += EMPTY_CELL;
      else if (y === 9 && x !== 8) row += "j";
      else row += x < 9 ? "a" : y < 9 ? "b" : "c";
    }
    rows.push(row);
  }
  return { width: size.width, height: size.height, rows };
}

export const PROCESS_CONTRACT = strategyContract({
  meta: z.object({ variable: z.boolean(), focusable: z.boolean() }),
  input: z.object({
    grid: GRID,
    size: z.custom<ArtSize>(),
    focus: z.custom<ProcessFocus>().exactOptional(),
  }),
  output: z.strictObject({ grid: GRID, changed: z.int().min(0), note: z.string() }),
  invariants: processProblems,
  context: (seed: number) => ({ rng: new SplitMix64(BigInt(seed)) }),
  examples: [
    { grid: exampleGrid(artSizeByKey("s17x18")), size: artSizeByKey("s17x18") },
    { grid: exampleGrid(artSizeByKey("s24x28")), size: artSizeByKey("s24x28") },
  ],
});

/** 落点里有几格属于这些格。 */
export const inFocus = (cells: readonly number[], focus: ProcessFocus | undefined): number[] =>
  focus === undefined ? [...cells] : cells.filter((p) => focus.cells[p] === 1);
