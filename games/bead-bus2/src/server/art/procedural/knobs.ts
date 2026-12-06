// 程序生图的旋钮（B2-0016 §5）：每个旋钮可给定值、给区间或不填；区间与不填时由候选的旋钮子流抽，按候选抽（每个候选
// 一组值），实际值进画作属性与报告。不填时在旋钮的全程里抽（`seed_points` 的下限是本候选的 `palette_k`）。
import { choice, z } from "@erp4/sdk";
import type { SplitMix64 } from "../../../shared/random.ts";

/** 用几种颜色（含墙色）：38×52 的颜色区间。 */
export const PALETTE_K = { min: 6, max: 16 } as const;
/** 分区的种子点个数（`mirror` 时是左半的点数）。 */
export const SEED_POINTS = { min: 6, max: 200 } as const;
/** 同色聚散 β：负值让相邻块倾向异色，正值倾向同色。 */
export const COHESION = { min: -3, max: 3 } as const;
/** 描边层数。 */
export const OUTLINE = { min: 0, max: 2 } as const;
/** 块大小悬殊：种子点生长速度取 exp(spread × 标准正态)。 */
export const SPREAD = { min: 0, max: 1.5 } as const;
export const SYMMETRIES = ["none", "mirror"] as const;
export type Symmetry = (typeof SYMMETRIES)[number];
export const SYMMETRY_TITLES: Readonly<Record<Symmetry, string>> = { none: "不对称", mirror: "左右对称" };

/** 一个数值旋钮的参数：定值或 [下限, 上限]。 */
function knob(
  bounds: { readonly min: number; readonly max: number },
  int: boolean,
  title: string,
  description: string,
) {
  const value = (int ? z.int() : z.number()).min(bounds.min).max(bounds.max);
  return z
    .union([value, z.tuple([value, value]).refine(([lo, hi]) => lo <= hi, "区间下限不能大于上限")])
    .optional()
    .meta({
      title,
      description: `${description}；给定值、[下限, 上限] 或不填（${bounds.min}–${bounds.max} 里按候选抽）`,
    });
}

export const KnobParams = {
  palette_k: knob(PALETTE_K, true, "颜色数", "用几种颜色，含墙色"),
  seed_points: knob(
    SEED_POINTS,
    true,
    "种子点数",
    "分区的种子点个数（块的多少），不少于颜色数；左右对称时是左半的点数",
  ),
  cohesion: knob(COHESION, false, "同色聚散", "负值让相邻块倾向异色，正值倾向同色"),
  outline: knob(OUTLINE, true, "描边层数", "0 不描边；1 异色相接处改为墙色（线宽 1）；2 两侧都改（线宽 2）"),
  spread: knob(SPREAD, false, "块大小悬殊", "种子点生长速度的离散度，0 即等速"),
  symmetry: choice(SYMMETRY_TITLES).optional().meta({ title: "对称", description: "不对称或左右对称；不填按候选抽" }),
};

type NumberKnob = number | readonly [number, number] | undefined;
export interface KnobArgs {
  readonly palette_k?: NumberKnob;
  readonly seed_points?: NumberKnob;
  readonly cohesion?: NumberKnob;
  readonly outline?: NumberKnob;
  readonly spread?: NumberKnob;
  readonly symmetry?: Symmetry | undefined;
}

/** 一个候选实际用的旋钮值。 */
export interface Knobs {
  readonly palette_k: number;
  readonly seed_points: number;
  readonly cohesion: number;
  readonly outline: number;
  readonly spread: number;
  readonly symmetry: Symmetry;
}

const lower = (v: NumberKnob, fallback: number) => (v === undefined ? fallback : typeof v === "number" ? v : v[0]);
const upper = (v: NumberKnob, fallback: number) => (v === undefined ? fallback : typeof v === "number" ? v : v[1]);

/** 参数间的约束：种子点数的下限不少于颜色数的上限（每色至少一块）。 */
export function knobProblems(args: KnobArgs): string[] {
  const k = upper(args.palette_k, PALETTE_K.max);
  const points = lower(args.seed_points, SEED_POINTS.min);
  return args.seed_points !== undefined && points < k ? [`种子点数下限 ${points} 少于颜色数上限 ${k}`] : [];
}

/** [0, 1) 的实数（取 53 位）。 */
export const unit = (rng: SplitMix64) => Number(rng.next() >> 11n) / 2 ** 53;
const int = (rng: SplitMix64, lo: number, hi: number) => lo + rng.below(hi - lo + 1);
const real = (rng: SplitMix64, lo: number, hi: number) => lo + (hi - lo) * unit(rng);

/** 按旋钮子流抽一个候选的旋钮值（顺序固定：颜色数 → 种子点 → 聚散 → 描边 → 悬殊 → 对称）。 */
export function resolveKnobs(args: KnobArgs, rng: SplitMix64): Knobs {
  const palette_k = int(rng, lower(args.palette_k, PALETTE_K.min), upper(args.palette_k, PALETTE_K.max));
  const pointsLo = Math.max(lower(args.seed_points, palette_k), palette_k);
  const seed_points = int(rng, pointsLo, Math.max(upper(args.seed_points, SEED_POINTS.max), pointsLo));
  const cohesion = real(rng, lower(args.cohesion, COHESION.min), upper(args.cohesion, COHESION.max));
  const outline = int(rng, lower(args.outline, OUTLINE.min), upper(args.outline, OUTLINE.max));
  const spread = real(rng, lower(args.spread, SPREAD.min), upper(args.spread, SPREAD.max));
  const symmetry = args.symmetry ?? (SYMMETRIES[rng.below(SYMMETRIES.length)] as Symmetry);
  return {
    palette_k,
    seed_points,
    cohesion: Math.round(cohesion * 1000) / 1000,
    outline,
    spread: Math.round(spread * 1000) / 1000,
    symmetry,
  };
}
