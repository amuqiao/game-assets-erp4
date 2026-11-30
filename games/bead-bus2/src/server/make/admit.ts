// 出关步骤①准入派生（B2-0006 §2 ①）：目标档位核对 → 读画作 PNG → 按关序的曲线行再准入 → 可行车数 T* → 每个 T 的车队：
// 按份额分的一支，加上被遮挡颜色依次拆到最多辆的变体（出关改进，B2-0006 实现修订），内容相同的只留一支。
// 纯函数：只做组合计算，不搜索；可解性在每个候选里精确判定（search 子 Job）。
import { type CurveRowSpec, rowBeads, rowTier, rowTitle } from "../../shared/curve.ts";
import { feasibleCars } from "../../shared/derive.ts";
import { occludedColors } from "../../shared/exposure.ts";
import { beadCounts, deriveFleet } from "../../shared/fleet.ts";
import { type CarSpec, Geometry } from "../../shared/rules/board.ts";
import { TIERS } from "../../shared/tiers.ts";
import { canExit, gridStats } from "../art/admission.ts";
import { artworkGridOf, readArtworkPng } from "../art/artwork-file.ts";
import type { Grid } from "../art/image.ts";

export type ArtworkGridValue = ReturnType<typeof artworkGridOf>;

/** 准入派生的结果：search 子 Job 的参数由它组成（网格约 1–2 KB，子 Job 不读来源件）。 */
export interface Admission {
  readonly artwork: ArtworkGridValue;
  /** 可行车数区间 T* 内每个车数的车队（份额车队在前、再按遮挡变体），按车数升序，内容各不相同。 */
  readonly fleets: CarSpec[][];
}

export type AdmitOutcome =
  | { readonly ok: true; readonly admission: Admission }
  | { readonly ok: false; readonly code: "BEAD_BUS2_ARTWORK_NOT_ADMITTED"; readonly detail: string };

const tierTitle = (id: string): string => TIERS.find((t) => t.id === id)?.title ?? id;

/**
 * 目标档位与关序的曲线行不符时给出详情（给人看，中文），相符或没给时为 null。一批出关只出同一档（主 agent 裁决，
 * 3C）：批量的 `target_grade` 是整批参数，条目的行档位与它不符时在这里报错。
 */
export function targetGradeMismatch(target: unknown, position: number, row: CurveRowSpec): string | null {
  if (target === undefined || target === row.tier) return null;
  return `目标档位为 ${tierTitle(String(target))}（${String(target)}），第 ${position} 关的曲线行是 ${rowTitle(row)}`;
}

/** 读画作、按行再准入并派生车队；画作对该行不合格或不可派生时给出逐条详情。 */
export function admitArtwork(png: Uint8Array, row: CurveRowSpec): AdmitOutcome {
  const read = readArtworkPng(png);
  if ("problems" in read)
    return { ok: false, code: "BEAD_BUS2_ARTWORK_NOT_ADMITTED", detail: read.problems.join("；") };
  const failed = rowProblems(read.grid, row);
  if (failed.length > 0)
    return {
      ok: false,
      code: "BEAD_BUS2_ARTWORK_NOT_ADMITTED",
      detail: `对曲线行 ${rowTitle(row)}：${failed.join("；")}`,
    };
  const { seats } = rowTier(row);
  const feasible = feasibleCars(
    gridStats(read.grid).perColor.map((c) => c.beads),
    seats,
    row.cars,
  );
  // 准入的「可派生」一条已通过，可行车数区间必不为空；为空是两处判据不一致的缺陷。
  if (feasible.cars === null) throw new Error(`admit: row ${row.key} admitted an artwork with no feasible car count`);
  const counts = beadCounts(read.grid.rows);
  const occluded = occludedColors(new Geometry(read.grid.width, read.grid.height, read.grid.rows));
  const fleets: CarSpec[][] = [];
  const seen = new Set<string>();
  for (let cars = feasible.cars.min; cars <= feasible.cars.max; cars++)
    for (let heavy = 0; heavy <= occluded.length; heavy++) {
      const fleet = deriveFleet(counts, cars, seats, occluded.slice(0, heavy));
      const key = fleet.map((c) => `${c.color}${c.seats}`).join(",");
      if (seen.has(key)) continue;
      seen.add(key);
      fleets.push(fleet);
    }
  return { ok: true, admission: { artwork: artworkGridOf(read.grid), fleets } };
}

const span = (min: number, max: number) => (min === max ? `${min}` : `${min}–${max}`);

/**
 * v1 出关的按行再准入（原 `art/admission.ts` 的行判据，画作管线 v2 已改为按预设尺寸准入后移到这里）：珠子数、颜色数、
 * 每色珠子数、可派生、能出珠，返回不过的条目。出关按 v2 改写（R28：只要求画作颜色数 ≥ N）时整段删除。
 */
function rowProblems(grid: Grid, row: CurveRowSpec): string[] {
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
  const exits = canExit(grid);
  const checks = [
    {
      title: "珠子数",
      expected: span(beadSpan.min, beadSpan.max),
      actual: `${stats.beads}`,
      ok: stats.beads >= beadSpan.min && stats.beads <= beadSpan.max,
    },
    {
      title: "颜色数",
      expected: span(row.colors.min, row.colors.max),
      actual: colorsActual,
      ok: stats.colors >= row.colors.min && stats.colors <= row.colors.max,
    },
    {
      title: "每色珠子数",
      expected: `≥ ${tier.seats.min}`,
      actual: `最少 ${stats.minColorBeads}`,
      ok: stats.colors > 0 && stats.minColorBeads >= tier.seats.min,
    },
    {
      title: "可派生",
      expected: `车数 ${span(row.cars.min, row.cars.max)}、座位 ${span(tier.seats.min, tier.seats.max)}`,
      actual: derivable,
      ok: feasible?.cars != null,
    },
    { title: "能出豆", expected: "至少一颗豆子能走出底边", actual: exits ? "能" : "不能", ok: exits },
  ];
  return checks.filter((c) => !c.ok).map((c) => `${c.title}：要求 ${c.expected}，实际 ${c.actual}`);
}
