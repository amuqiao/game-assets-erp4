// 程序生图的旋钮（B2-0016 §5）：每个旋钮可给定值、给区间或不填；区间与不填时由候选的旋钮子流抽，按候选抽（每个候选
// 一组值），实际值进画作属性与报告。不填时在旋钮的全程里抽（`regions` 的下限是本候选的 `colors`）。
import { choice, z } from "@erp4/sdk";
import type { ArtSize } from "../../../shared/artwork/sizes.ts";
import type { SplitMix64 } from "../../../shared/core/random.ts";

/** 可填写的颜色区间；默认值及准入仍取当前画幅。 */
export const COLOR_COUNT = { min: 2, max: 19 } as const;
/** 区域数：加权 Voronoi 的站点数，一个站点长成一个区域（`mirror` 时是左半的区域数）。 */
export const REGIONS = { min: 2, max: 200 } as const;
/** Potts 耦合强度 β：正值（铁磁）相邻区域倾向同色，负值（反铁磁）倾向异色。 */
export const COUPLING = { min: -3, max: 3 } as const;
/** 描边宽度（像素）。 */
export const OUTLINE_WIDTH = { min: 0, max: 2 } as const;
/** 权重离散度 σ：乘性加权 Voronoi 的站点权重（生长速度）取 exp(σ × 标准正态)，σ 越大区域面积越不均。 */
export const WEIGHT_SIGMA = { min: 0, max: 1.5 } as const;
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
    .union([
      value.meta({ title: "固定值" }),
      z
        .tuple([value.meta({ title: "下限" }), value.meta({ title: "上限" })])
        .refine(([lo, hi]) => lo <= hi, "区间下限不能大于上限")
        .meta({ title: "随机区间" }),
    ])
    .optional()
    .meta({
      title,
      description: `${description}；给定值、[下限, 上限] 或不填（${bounds.min}–${bounds.max} 里按候选抽）`,
    });
}

export const KnobParams = {
  colors: knob(COLOR_COUNT, true, "颜色数", "用几种颜色，含墙色"),
  regions: knob(
    REGIONS,
    true,
    "区域数",
    "加权 Voronoi 的站点数，一个站点长成一个区域；不少于颜色数；镜像对称时是左半的区域数",
  ),
  coupling: knob(COUPLING, false, "Potts 耦合强度", "正值相邻区域倾向同色（铁磁），负值倾向异色（反铁磁）"),
  outline_width: knob(
    OUTLINE_WIDTH,
    true,
    "描边宽度",
    "0 不描边；1 异色相接处改一格为描边色（线宽 1）；2 两侧都改（线宽 2）",
  ),
  weight_sigma: knob(WEIGHT_SIGMA, false, "权重离散度", "站点权重（生长速度）的对数标准差 σ，0 即等权、区域大小接近"),
  symmetry: choice(SYMMETRY_TITLES)
    .optional()
    .meta({ title: "镜像对称", description: "不对称或左右镜像对称；不填按候选抽" }),
};

type NumberKnob = number | readonly [number, number] | undefined;
export interface KnobArgs {
  readonly colors?: NumberKnob;
  readonly regions?: NumberKnob;
  readonly coupling?: NumberKnob;
  readonly outline_width?: NumberKnob;
  readonly weight_sigma?: NumberKnob;
  readonly symmetry?: Symmetry | undefined;
}

/** 一个候选实际用的旋钮值。 */
export interface Knobs {
  readonly colors: number;
  readonly regions: number;
  readonly coupling: number;
  readonly outline_width: number;
  readonly weight_sigma: number;
  readonly symmetry: Symmetry;
}

const lower = (v: NumberKnob, fallback: number) => (v === undefined ? fallback : typeof v === "number" ? v : v[0]);
const upper = (v: NumberKnob, fallback: number) => (v === undefined ? fallback : typeof v === "number" ? v : v[1]);

/** 参数间的约束：区域数的下限不少于颜色数的上限（每色至少一个区域）。 */
export function knobProblems(args: KnobArgs, size: ArtSize): string[] {
  const k = upper(args.colors, proceduralKnobDefaults(size).colors.max);
  const points = lower(args.regions, REGIONS.min);
  return args.regions !== undefined && points < k ? [`区域数下限 ${points} 少于颜色数上限 ${k}`] : [];
}

/** [0, 1) 的实数（取 53 位）。 */
export const unit = (rng: SplitMix64) => Number(rng.next() >> 11n) / 2 ** 53;
const int = (rng: SplitMix64, lo: number, hi: number) => lo + rng.below(hi - lo + 1);
const real = (rng: SplitMix64, lo: number, hi: number) => lo + (hi - lo) * unit(rng);

/** 以每个区域的格数控制细节密度。38×52 保留原有候选分布。 */
export function proceduralKnobDefaults(size: ArtSize) {
  const area = size.width * size.height;
  return {
    colors: { min: size.colors.min, max: Math.min(size.colors.max, 16) },
    regions: { max: Math.max(size.colors.max, Math.round((REGIONS.max * area) / (38 * 52))) },
    outline_width: { max: Math.min(OUTLINE_WIDTH.max, Math.floor(Math.min(size.width, size.height) / 18)) },
  };
}

/** 按旋钮子流抽一个候选的旋钮值（顺序固定：颜色数 → 区域数 → 耦合强度 → 描边宽度 → 权重离散度 → 对称）。 */
export function resolveKnobs(args: KnobArgs, rng: SplitMix64, size: ArtSize): Knobs {
  const defaults = proceduralKnobDefaults(size);
  const colors = int(rng, lower(args.colors, defaults.colors.min), upper(args.colors, defaults.colors.max));
  const pointsLo = Math.max(lower(args.regions, colors), colors);
  const regions = int(rng, pointsLo, Math.max(upper(args.regions, defaults.regions.max), pointsLo));
  const coupling = real(rng, lower(args.coupling, COUPLING.min), upper(args.coupling, COUPLING.max));
  const outline_width = int(
    rng,
    lower(args.outline_width, OUTLINE_WIDTH.min),
    upper(args.outline_width, defaults.outline_width.max),
  );
  const weight_sigma = real(
    rng,
    lower(args.weight_sigma, WEIGHT_SIGMA.min),
    upper(args.weight_sigma, WEIGHT_SIGMA.max),
  );
  const symmetry = args.symmetry ?? (SYMMETRIES[rng.below(SYMMETRIES.length)] as Symmetry);
  return {
    colors,
    regions,
    coupling: Math.round(coupling * 1000) / 1000,
    outline_width,
    weight_sigma: Math.round(weight_sigma * 1000) / 1000,
    symmetry,
  };
}
