// 管线第 5 步（B2-0005 §5）：画作对所选预设尺寸的准入，逐条给出判据、实际值与结果：尺寸、颜色数（低于下限即「颜色
// 不足」，R8）、同图色差（两两不小于 `PICTURE_MIN_DELTA_E`，§3）、空格（只有单主体留空允许）、能出珠。保真分只进
// 报告、不拦截。

import { EMPTY_CELL, PALETTE } from "../../shared/core/palette.ts";
import { PICTURE_MIN_DELTA_E } from "../../shared/limits.ts";
import type { Grid } from "./image.ts";
import { closestPair, colorCounts } from "./merge.ts";
import type { ArtSize } from "./sizes.ts";

export type CheckId = "SIZE" | "COLORS" | "DISTINCT" | "EMPTY" | "EXIT";

export interface Check {
  readonly id: CheckId;
  /** 中文条件名。 */
  readonly title: string;
  /** 判据（中文）。 */
  readonly expected: string;
  /** 实际（中文）。 */
  readonly actual: string;
  readonly ok: boolean;
  /** 不通过时给人看的一句话（缺省按「条件：要求 …，实际 …」）。 */
  readonly problem?: string;
}

/** 网格的量：宽高、珠子数、空格数、颜色数、各色珠子数（只含出现的颜色，按调色板序）。 */
export function gridStats(grid: Grid) {
  const counts = colorCounts(grid);
  const perColor = counts.flatMap((n, i) =>
    n > 0 ? [{ key: (PALETTE[i] as (typeof PALETTE)[number]).key, beads: n }] : [],
  );
  const beads = perColor.reduce((sum, c) => sum + c.beads, 0);
  return {
    width: grid.width,
    height: grid.height,
    beads,
    empty: grid.width * grid.height - beads,
    colors: perColor.length,
    perColor,
    minColorBeads: perColor.length === 0 ? 0 : Math.min(...perColor.map((c) => c.beads)),
  };
}

/** 点缀色（B2-0005 §4、§6）：珠子数 < 该预设 Smax 的颜色，按调色板序。 */
export function accentColors(grid: Grid, size: ArtSize): { key: string; beads: number }[] {
  return gridStats(grid).perColor.filter((c) => c.beads < size.smax);
}

/**
 * 能出珠（D3-02、B2-0002 §1 合法性）：至少一颗珠子能经空格（上下左右）走到底行；本身在底行的珠子直接可出。
 */
export function canExit(grid: Grid): boolean {
  const { width, height, rows } = grid;
  const cell = (x: number, y: number) => (rows[y] as string)[x] as string;
  const bottom = height - 1;
  for (let x = 0; x < width; x++) if (cell(x, bottom) !== EMPTY_CELL) return true;
  // 底行全空：从底行的空格出发，沿空格扩展；碰到的珠子能出。
  const seen = new Uint8Array(width * height);
  const queue: number[] = [];
  for (let x = 0; x < width; x++) {
    seen[bottom * width + x] = 1;
    queue.push(bottom * width + x);
  }
  for (let head = 0; head < queue.length; head++) {
    const at = queue[head] as number;
    const [x, y] = [at % width, Math.floor(at / width)];
    for (const [nx, ny] of [
      [x - 1, y],
      [x + 1, y],
      [x, y - 1],
      [x, y + 1],
    ] as const) {
      if (nx < 0 || nx >= width || ny < 0 || ny >= height || seen[ny * width + nx] === 1) continue;
      if (cell(nx, ny) !== EMPTY_CELL) return true;
      seen[ny * width + nx] = 1;
      queue.push(ny * width + nx);
    }
  }
  return false;
}

/** 对所选预设逐条准入；`ok` 全为真才准入。 */
export function admissionChecks(grid: Grid, size: ArtSize): Check[] {
  const stats = gridStats(grid);
  const { min, max } = size.colors;
  const exits = canExit(grid);
  const subject = size.composition === "SUBJECT";
  const closest = closestPair(grid);
  return [
    {
      id: "SIZE",
      title: "尺寸",
      expected: `${size.width}×${size.height}`,
      actual: `${stats.width}×${stats.height}`,
      ok: stats.width === size.width && stats.height === size.height,
    },
    {
      id: "COLORS",
      title: "颜色数",
      expected: `${min}–${max}`,
      actual:
        stats.colors < min
          ? `${stats.colors}（颜色不足）`
          : stats.colors > max
            ? `${stats.colors}（颜色太多）`
            : `${stats.colors}`,
      ok: stats.colors >= min && stats.colors <= max,
      ...(stats.colors < min
        ? {
            problem: `颜色不足：${stats.colors} 色，${size.title} 至少 ${min} 色；请重新出图（换种子或换题材）或换更小的尺寸`,
          }
        : {}),
    },
    {
      id: "DISTINCT",
      title: "同图色差",
      expected: `两两 ≥ ${PICTURE_MIN_DELTA_E}`,
      actual: closest === null ? "不足两色" : `最近一对 ${closest.pair.join("、")} ${closest.deltaE.toFixed(1)}`,
      ok: closest === null || closest.deltaE >= PICTURE_MIN_DELTA_E,
    },
    {
      id: "EMPTY",
      title: "空格",
      expected: subject ? "允许（单主体留空）" : "不允许（铺满）",
      actual: `${stats.empty} 格`,
      ok: subject || stats.empty === 0,
    },
    {
      id: "EXIT",
      title: "能出珠",
      expected: "至少一颗珠子能走出底边",
      actual: exits ? "能" : "不能",
      ok: exits,
    },
  ];
}

/** 不过的条目，一条一句（报告与失败详情用）。 */
export const failedChecks = (checks: readonly Check[]): string[] =>
  checks.filter((c) => !c.ok).map((c) => c.problem ?? `${c.title}：要求 ${c.expected}，实际 ${c.actual}`);
