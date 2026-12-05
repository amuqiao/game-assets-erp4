// 画面模型与画面规格（B2-0006 §8，R62）：指标定义固定在代码（`shared/features/picture.ts`），指标区间是模型里带版本的
// 数据；规格只选区间名。损失 = 各项越界量 ÷ 尺度之和（约束违反度），命中 = 六项都在区间内。阶段 1 只量与报告，
// 不参与挑选（挑选仍按保真分，R61）。
import { pictureReadings } from "../../../shared/features/index.ts";
import { registry } from "../../../shared/registry.ts";
import { SIZE_KEYS, type SizeKey } from "../../../shared/sizes.ts";
import type { Grid } from "../image.ts";
import type { ArtSize } from "../sizes.ts";

export const PICTURE_KEYS = ["choice", "narrow", "occluded_share", "top_region", "noise", "fidelity"] as const;
export type PictureKey = (typeof PICTURE_KEYS)[number];
export type PictureValues = Readonly<Record<PictureKey, number>>;
export type PictureInterval = readonly [number, number];
export type PictureIntervals = Readonly<Record<PictureKey, PictureInterval>>;

/** 每项的值域（合格测试用）：`choice` 是颜色数，不超过调色板；其余是比例。 */
export const PICTURE_RANGE: PictureIntervals = {
  choice: [0, 25],
  narrow: [0, 1],
  occluded_share: [0, 1],
  top_region: [0, 1],
  noise: [0, 1],
  fidelity: [0, 1],
};

export interface PictureProfile {
  readonly title: string;
  readonly base: PictureIntervals;
  readonly by_size: Readonly<Partial<Record<SizeKey, Partial<PictureIntervals>>>>;
}

export interface PictureModel {
  readonly key: string;
  readonly version: number;
  readonly title: string;
  readonly profiles: Readonly<Record<string, PictureProfile>>;
  readonly scale: PictureValues;
}

/** 孤点率上沿随尺寸变（格子越少，同一笔画越容易成孤点）；两个区间名共用。 */
const NOISE_BY_SIZE: Readonly<Record<SizeKey, Partial<PictureIntervals>>> = {
  s17x18: { noise: [0, 0.3] },
  s24x28: { noise: [0, 0.2] },
  s30x32: { noise: [0, 0.15] },
  s38x42: { noise: [0, 0.12] },
  s38x52: { noise: [0, 0.1] },
};

/**
 * `p1` 版本 1（暂定，RS-21 竞品 P10–P90 放宽；RS-22 用本实现在开发集上重算后改写，改写即版本 +1）。
 * 尺度取竞品参考分布的 (P90 − P10) ÷ 2；保真分没有竞品参考，暂取 0.05。
 */
export const p1: PictureModel = Object.freeze({
  key: "p1",
  version: 1,
  title: "画面 p1",
  profiles: Object.freeze<Record<string, PictureProfile>>({
    rich: {
      title: "丰富",
      base: {
        choice: [4, 9],
        narrow: [0, 0.2],
        occluded_share: [0.75, 1],
        top_region: [0, 0.25],
        noise: [0, 0.1],
        fidelity: [0.8, 1],
      },
      by_size: NOISE_BY_SIZE,
    },
    light: {
      title: "轻",
      base: {
        choice: [1.5, 9],
        narrow: [0, 0.8],
        occluded_share: [0, 1],
        top_region: [0, 0.6],
        noise: [0, 0.1],
        fidelity: [0.8, 1],
      },
      by_size: NOISE_BY_SIZE,
    },
  }),
  scale: Object.freeze({
    choice: 1.35,
    narrow: 0.06,
    occluded_share: 0.04,
    top_region: 0.06,
    noise: 0.03,
    fidelity: 0.05,
  }),
});

export const PICTURE_MODELS = registry<PictureModel>("picture model", [p1]);

export interface PictureSpec {
  readonly key: string;
  readonly title: string;
  readonly model: string;
  readonly profile: string;
  readonly by_size: Readonly<Partial<Record<SizeKey, { readonly profile: string }>>>;
}

/** 预设（首版只有一个，`art_generate` 与 `art_select` 都用它）。 */
export const STANDARD_PICTURE: PictureSpec = Object.freeze({
  key: "standard",
  title: "标准",
  model: "p1",
  profile: "rich",
  by_size: Object.freeze({ s17x18: { profile: "light" } }),
});

export const PICTURE_SPECS: readonly PictureSpec[] = [STANDARD_PICTURE];

export interface ResolvedPicture {
  readonly spec: PictureSpec;
  readonly model: PictureModel;
  readonly profile: string;
  readonly intervals: PictureIntervals;
}

/** 规格在某尺寸上的生效区间。模型、区间名都须已登记（合格测试保证，这里取不到即是缺陷，抛错）。 */
export function resolvePicture(spec: PictureSpec, size: SizeKey): ResolvedPicture {
  const model = PICTURE_MODELS.get(spec.model);
  const profile = spec.by_size[size]?.profile ?? spec.profile;
  const found = model.profiles[profile];
  if (found === undefined) throw new RangeError(`picture model ${model.key} has no profile ${profile}`);
  return { spec, model, profile, intervals: { ...found.base, ...found.by_size[size] } };
}

export interface PictureAssessment {
  readonly resolved: ResolvedPicture;
  readonly values: PictureValues;
  /** 每项越界量 ÷ 尺度（在区间内为 0）。 */
  readonly gaps: PictureValues;
  /** 两位小数。 */
  readonly loss: number;
  readonly hit: boolean;
  /** 只记录、不进损失的读数。 */
  readonly rowColors: number;
}

/** 越界量 ÷ 尺度。 */
export function pictureGap(value: number, [lo, hi]: PictureInterval, scale: number): number {
  return Math.max(0, lo - value, value - hi) / scale;
}

/** 量一张画（原件网格 + 规整保真分）并按规格判命中、算损失。 */
export function assessPicture(grid: Grid, size: ArtSize, fidelity: number, spec = STANDARD_PICTURE): PictureAssessment {
  const resolved = resolvePicture(spec, size.key);
  const r = pictureReadings(grid, size.smax);
  const values: PictureValues = {
    choice: r.choice,
    narrow: r.narrow,
    occluded_share: r.occludedShare,
    top_region: r.topRegion,
    noise: r.noise,
    fidelity: Math.round(fidelity * 1000) / 1000,
  };
  const gaps = Object.fromEntries(
    PICTURE_KEYS.map((k) => [k, pictureGap(values[k], resolved.intervals[k], resolved.model.scale[k])]),
  ) as Record<PictureKey, number>;
  const loss = Math.round(PICTURE_KEYS.reduce((sum, k) => sum + gaps[k], 0) * 100) / 100;
  return { resolved, values, gaps, loss, hit: PICTURE_KEYS.every((k) => gaps[k] === 0), rowColors: r.rowColors };
}

/** 合格测试（B2-0006 §8.4）的结构部分：返回问题清单，空即合格。 */
export function pictureModelProblems(model: PictureModel, specs: readonly PictureSpec[]): string[] {
  const problems: string[] = [];
  for (const k of PICTURE_KEYS)
    if (!(model.scale[k] > 0)) problems.push(`${model.key}: scale of ${k} must be > 0, got ${model.scale[k]}`);
  for (const [name, profile] of Object.entries(model.profiles)) {
    const sizes = Object.keys(profile.by_size);
    for (const s of sizes)
      if (!SIZE_KEYS.includes(s as SizeKey)) problems.push(`${model.key}.${name}: unknown size ${s}`);
    for (const size of SIZE_KEYS) {
      const intervals = { ...profile.base, ...profile.by_size[size] };
      for (const k of PICTURE_KEYS) {
        const [lo, hi] = intervals[k];
        const [min, max] = PICTURE_RANGE[k];
        if (!(lo <= hi && lo >= min && hi <= max))
          problems.push(`${model.key}.${name}.${size}.${k}: interval [${lo}, ${hi}] is not inside [${min}, ${max}]`);
      }
    }
  }
  for (const spec of specs) {
    if (spec.model !== model.key) continue;
    for (const s of Object.keys(spec.by_size))
      if (!SIZE_KEYS.includes(s as SizeKey)) problems.push(`spec ${spec.key}: unknown size ${s}`);
    for (const size of SIZE_KEYS) {
      const profile = spec.by_size[size]?.profile ?? spec.profile;
      if (model.profiles[profile] === undefined) problems.push(`spec ${spec.key}.${size}: unknown profile ${profile}`);
      if (profile === spec.key) problems.push(`spec ${spec.key}: profile name equals the preset key`);
    }
  }
  return problems;
}
