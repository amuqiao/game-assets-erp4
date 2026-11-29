// 管线第 6 步（B2-0005 §4）：画作对目标曲线行的准入，逐条给出判据、实际值与结果。画作件的 `validate_content` 与出关
// 步骤①（3C）也调它，判据只有这一份。
import { type CurveRowSpec, rowBeads, rowTier } from "../../shared/curve.ts";
import { feasibleCars } from "../../shared/derive.ts";
import { EMPTY_CELL, PALETTE } from "../../shared/palette.ts";
import type { Grid } from "./image.ts";
import { colorCounts } from "./merge.ts";

export type CheckId = "BEADS" | "COLORS" | "COLOR_BEADS" | "DERIVABLE" | "EXIT";

export interface Check {
  readonly id: CheckId;
  /** 中文条件名。 */
  readonly title: string;
  /** 判据（中文）。 */
  readonly expected: string;
  /** 实际（中文）。 */
  readonly actual: string;
  readonly ok: boolean;
}

const span = (min: number, max: number) => (min === max ? `${min}` : `${min}–${max}`);

/** 网格的量：宽高、珠子数、颜色数、各色珠子数（只含出现的颜色，按调色板序）。 */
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
    colors: perColor.length,
    perColor,
    minColorBeads: perColor.length === 0 ? 0 : Math.min(...perColor.map((c) => c.beads)),
  };
}

/**
 * 能出豆（D3-02、B2-0002 §1 合法性）：至少一颗豆子能经空格（上下左右）走到底行；本身在底行的豆子直接可出。
 */
export function canExit(grid: Grid): boolean {
  const { width, height, rows } = grid;
  const cell = (x: number, y: number) => (rows[y] as string)[x] as string;
  const bottom = height - 1;
  for (let x = 0; x < width; x++) if (cell(x, bottom) !== EMPTY_CELL) return true;
  // 底行全空：从底行的空格出发，沿空格扩展；碰到的豆子能出。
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

/** 对目标行逐条准入；`ok` 全为真才准入。 */
export function admissionChecks(grid: Grid, row: CurveRowSpec): Check[] {
  const tier = rowTier(row);
  const stats = gridStats(grid);
  const beadSpan = rowBeads(row);
  const feasible =
    stats.colors === 0
      ? null
      : feasibleCars(
          stats.perColor.map((c) => c.beads),
          tier.seats,
          row.cars,
        );
  const colorsActual =
    stats.colors < row.colors.min
      ? `${stats.colors}（颜色太少）`
      : stats.colors > row.colors.max
        ? `${stats.colors}（颜色太多）`
        : `${stats.colors}`;
  const derivable =
    feasible === null
      ? "没有颜色"
      : feasible.cars !== null
        ? `可行车数 ${span(feasible.cars.min, feasible.cars.max)}`
        : feasible.perColor.some((s) => s.min > s.max)
          ? `${stats.perColor
              .filter((_, i) => {
                const s = feasible.perColor[i] as { min: number; max: number };
                return s.min > s.max;
              })
              .map((c) => `${c.key} 色 ${c.beads} 颗`)
              .join("、")}拆不成座位 ${span(tier.seats.min, tier.seats.max)} 的车`
          : `各色可拆 ${span(feasible.total.min, feasible.total.max)} 辆，与行的车数不相交`;
  return [
    {
      id: "BEADS",
      title: "珠子数",
      expected: span(beadSpan.min, beadSpan.max),
      actual: `${stats.beads}`,
      ok: stats.beads >= beadSpan.min && stats.beads <= beadSpan.max,
    },
    {
      id: "COLORS",
      title: "颜色数",
      expected: span(row.colors.min, row.colors.max),
      actual: colorsActual,
      ok: stats.colors >= row.colors.min && stats.colors <= row.colors.max,
    },
    {
      id: "COLOR_BEADS",
      title: "每色珠子数",
      expected: `≥ ${tier.seats.min}`,
      actual: `最少 ${stats.minColorBeads}`,
      ok: stats.colors > 0 && stats.minColorBeads >= tier.seats.min,
    },
    {
      id: "DERIVABLE",
      title: "可派生",
      expected: `车数 ${span(row.cars.min, row.cars.max)}、座位 ${span(tier.seats.min, tier.seats.max)}`,
      actual: derivable,
      ok: feasible?.cars != null,
    },
    {
      id: "EXIT",
      title: "能出豆",
      expected: "至少一颗豆子能走出底边",
      actual: canExit(grid) ? "能" : "不能",
      ok: canExit(grid),
    },
  ];
}

/** 不过的条目，一条一句（报告与失败详情用）。 */
export const failedChecks = (checks: readonly Check[]): string[] =>
  checks.filter((c) => !c.ok).map((c) => `${c.title}：要求 ${c.expected}，实际 ${c.actual}`);
