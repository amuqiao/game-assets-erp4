// 画面模型与画面规格（B2-0006 §8，R62、R65）：指标定义固定在代码（`shared/features/picture.ts`），指标区间是模型里带版本
// 的数据；规格只选区间名。损失 = 进损失各项的越界量 ÷ 尺度之和（约束违反度），命中 = 这些项都在区间内。每个模型声明
// 自己进损失的项（`keys`）：`p1` 四项，`p2` 再加最大块占比与每行颜色数（§8.8），`p3` 把可选色按进度分段取量、大块改
// 量全部大块（§8.9）；不进损失的读数只记录。
import { defineRegistry } from "@erp4/sdk";
import { CHOICE_BANDS, pictureReadings } from "../../../shared/features/index.ts";
import { PALETTE_SIZE } from "../../../shared/limits.ts";
import { SIZE_KEYS, type SizeKey } from "../../../shared/sizes.ts";
import type { Grid } from "../image.ts";
import type { ArtSize, Composition } from "../sizes.ts";

/** 可以进损失的读数（全集）；哪些进由模型的 `keys` 定。 */
export const PICTURE_KEYS = [
  "narrow",
  "occluded_share",
  "noise",
  "fidelity",
  "top_region",
  "row_colors",
  "choice_1",
  "choice_2",
  "choice_3",
  "choice_4",
  "choice_5",
  "big_share",
] as const;
export type PictureKey = (typeof PICTURE_KEYS)[number];
export type PictureValues = Readonly<Record<PictureKey, number>>;
export type PictureInterval = readonly [number, number];
export type PictureIntervals = Readonly<Partial<Record<PictureKey, PictureInterval>>>;

/** 分段可选色的键，开局在前（与 `CHOICE_BANDS` 一一对应）。 */
export const CHOICE_KEYS = ["choice_1", "choice_2", "choice_3", "choice_4", "choice_5"] as const;
if (CHOICE_KEYS.length !== CHOICE_BANDS) throw new Error("CHOICE_KEYS must match CHOICE_BANDS");
export type ChoiceKey = (typeof CHOICE_KEYS)[number];
export const isChoiceKey = (key: PictureKey): key is ChoiceKey => (CHOICE_KEYS as readonly string[]).includes(key);

/** 每项的值域（合格测试用）：每行颜色数是颜色数，其余都是比例。 */
export const PICTURE_RANGE: Readonly<Record<PictureKey, PictureInterval>> = {
  narrow: [0, 1],
  occluded_share: [0, 1],
  noise: [0, 1],
  fidelity: [0, 1],
  top_region: [0, 1],
  row_colors: [0, PALETTE_SIZE],
  choice_1: [0, PALETTE_SIZE],
  choice_2: [0, PALETTE_SIZE],
  choice_3: [0, PALETTE_SIZE],
  choice_4: [0, PALETTE_SIZE],
  choice_5: [0, PALETTE_SIZE],
  big_share: [0, 1],
};

export interface PictureProfile {
  readonly title: string;
  readonly base: PictureIntervals;
  readonly by_size: Readonly<Partial<Record<SizeKey, PictureIntervals>>>;
}

export interface PictureModel {
  readonly key: string;
  readonly version: number;
  readonly title: string;
  /** 进损失的项（按报告的展示顺序）。 */
  readonly keys: readonly PictureKey[];
  readonly profiles: Readonly<Record<string, PictureProfile>>;
  readonly scale: Readonly<Partial<Record<PictureKey, number>>>;
}

/** 孤点率上沿随尺寸变（格子越少，同一笔画越容易成孤点）；各区间名共用。 */
const NOISE_BY_SIZE: Readonly<Record<SizeKey, PictureIntervals>> = {
  s17x18: { noise: [0, 0.3] },
  s24x28: { noise: [0, 0.2] },
  s30x32: { noise: [0, 0.15] },
  s38x42: { noise: [0, 0.12] },
  s38x52: { noise: [0, 0.1] },
};

/**
 * `p1` 版本 1（暂定）：区间取竞品原图（本实现量）的 P10–P90 再放宽，并经出关手感实验验证（B2-0006 §8.1）；
 * 尺度 = 竞品原图的 (P90 − P10) ÷ 2，保真分没有竞品参考，暂取 0.05。改写区间或尺度即版本 +1。保留登记，不再默认使用。
 */
export const p1: PictureModel = Object.freeze<PictureModel>({
  key: "p1",
  version: 1,
  title: "画面 p1",
  keys: ["narrow", "occluded_share", "noise", "fidelity"],
  profiles: Object.freeze<Record<string, PictureProfile>>({
    rich: {
      title: "丰富",
      base: { narrow: [0, 0.2], occluded_share: [0.75, 1], noise: [0, 0.1], fidelity: [0.8, 1] },
      by_size: NOISE_BY_SIZE,
    },
    light: {
      title: "轻",
      // 窄口率不限：入门画常只有 2–3 色，按「≤ 2 色即没得选」量，2 色的画窄口率恒为 1。
      base: { narrow: [0, 1], occluded_share: [0, 1], noise: [0, 0.1], fidelity: [0.8, 1] },
      by_size: NOISE_BY_SIZE,
    },
  }),
  scale: Object.freeze({ narrow: 0.036, occluded_share: 0.038, noise: 0.019, fidelity: 0.05 }),
});

/** `p2` 的每行颜色数下沿随尺寸变（竞品缩到小尺寸后每行颜色数随格子变少，RS-21 §5）；孤点率同 `p1`。 */
const P2_RICH_BY_SIZE: Readonly<Record<SizeKey, PictureIntervals>> = {
  s17x18: { ...NOISE_BY_SIZE.s17x18, row_colors: [3, PALETTE_SIZE] },
  s24x28: { ...NOISE_BY_SIZE.s24x28, row_colors: [3.8, PALETTE_SIZE] },
  s30x32: { ...NOISE_BY_SIZE.s30x32, row_colors: [4, PALETTE_SIZE] },
  s38x42: { ...NOISE_BY_SIZE.s38x42, row_colors: [4.5, PALETTE_SIZE] },
  s38x52: { ...NOISE_BY_SIZE.s38x52, row_colors: [4.5, PALETTE_SIZE] },
};

/**
 * `p2` 版本 1（B2-0006 §8.8，R65）：在 `p1` 四项上加最大块占比（上沿）与每行颜色数（下沿）；区间取竞品 38×52 原图
 * 18 张的 P10–P90 再放宽，尺度 = (P90 − P10) ÷ 2。改写区间或尺度即版本 +1。
 */
export const p2: PictureModel = Object.freeze<PictureModel>({
  key: "p2",
  version: 1,
  title: "画面 p2",
  keys: ["narrow", "occluded_share", "top_region", "row_colors", "noise", "fidelity"],
  profiles: Object.freeze<Record<string, PictureProfile>>({
    rich: {
      title: "丰富",
      base: {
        narrow: [0, 0.15],
        occluded_share: [0.8, 1],
        top_region: [0, 0.16],
        noise: [0, 0.1],
        fidelity: [0.8, 1],
      },
      by_size: P2_RICH_BY_SIZE,
    },
    light: {
      title: "轻",
      // 入门画只管「不碎、切得准」：窄口率、遮挡、大块与每行颜色数都不限（同 `p1` 的「轻」）。
      base: {
        narrow: [0, 1],
        occluded_share: [0, 1],
        top_region: [0, 1],
        row_colors: [0, PALETTE_SIZE],
        noise: [0, 0.1],
        fidelity: [0.8, 1],
      },
      by_size: NOISE_BY_SIZE,
    },
  }),
  scale: Object.freeze({
    narrow: 0.033,
    occluded_share: 0.036,
    top_region: 0.042,
    row_colors: 0.72,
    noise: 0.019,
    fidelity: 0.05,
  }),
});

/** `p3` 的分段可选色下沿：38 宽两档按下表，小尺寸按格子少乘系数（同 `p2` 每行颜色数随尺寸的比例）。 */
const P3_CHOICE_FLOOR = [3.8, 5.2, 5.5, 5.2, 3.5] as const;
const choiceFloors = (factor: number): PictureIntervals =>
  Object.fromEntries(
    CHOICE_KEYS.map((k, b) => [k, [Math.round((P3_CHOICE_FLOOR[b] as number) * factor * 10) / 10, PALETTE_SIZE]]),
  );
const P3_RICH_BY_SIZE: Readonly<Record<SizeKey, PictureIntervals>> = {
  s17x18: { ...NOISE_BY_SIZE.s17x18, ...choiceFloors(0.67) },
  s24x28: { ...NOISE_BY_SIZE.s24x28, ...choiceFloors(0.84) },
  s30x32: { ...NOISE_BY_SIZE.s30x32, ...choiceFloors(0.89) },
  s38x42: { ...NOISE_BY_SIZE.s38x42, ...choiceFloors(1) },
  s38x52: { ...NOISE_BY_SIZE.s38x52, ...choiceFloors(1) },
};
const NO_CHOICE_FLOOR: PictureIntervals = Object.fromEntries(CHOICE_KEYS.map((k) => [k, [0, PALETTE_SIZE]]));

/**
 * `p3` 版本 1（B2-0006 §8.9，R65）：可选色按层取量——把画面层模拟按进度分 5 段，每段的可选色各有下沿（两头低、中间
 * 高）；大片色块改量「超过 2 车的块合计占比」。下沿与上沿参考竞品 38×52 原图 19 张的分布（约在 P25 与中位之间，
 * 竞品只作参考），是可调的目标；尺度取能让一段差 0.5 色就明显进损失的量。窄口率、最大块、每行颜色数只记录。
 */
export const p3: PictureModel = Object.freeze<PictureModel>({
  key: "p3",
  version: 1,
  title: "画面 p3",
  keys: [...CHOICE_KEYS, "big_share", "occluded_share", "noise", "fidelity"],
  profiles: Object.freeze<Record<string, PictureProfile>>({
    rich: {
      title: "丰富",
      base: { big_share: [0, 0.35], occluded_share: [0.8, 1], noise: [0, 0.1], fidelity: [0.8, 1] },
      by_size: P3_RICH_BY_SIZE,
    },
    light: {
      title: "轻",
      // 入门画只管「不碎、切得准」（同 `p2` 的「轻」）。
      base: { ...NO_CHOICE_FLOOR, big_share: [0, 1], occluded_share: [0, 1], noise: [0, 0.1], fidelity: [0.8, 1] },
      by_size: NOISE_BY_SIZE,
    },
  }),
  scale: Object.freeze({
    choice_1: 0.5,
    choice_2: 0.5,
    choice_3: 0.5,
    choice_4: 0.5,
    choice_5: 0.5,
    big_share: 0.1,
    occluded_share: 0.036,
    noise: 0.019,
    fidelity: 0.05,
  }),
});

export const PICTURE_MODELS = defineRegistry({ kind: "picture_model", title: "画面模型", entries: [p1, p2, p3] });

export interface PictureSpec {
  readonly key: string;
  readonly title: string;
  readonly model: string;
  readonly profile: string;
  readonly by_size: Readonly<Partial<Record<SizeKey, { readonly profile: string }>>>;
  /** 透明留空的画用的区间名（与尺寸无关，B2-0006 §8.8）。 */
  readonly subject_profile: string;
}

/** 预设（首版只有一个，`art_generate` 与 `art_select` 都用它）。 */
export const STANDARD_PICTURE: PictureSpec = Object.freeze({
  key: "standard",
  title: "标准",
  model: "p3",
  profile: "rich",
  by_size: Object.freeze({ s17x18: { profile: "light" } }),
  subject_profile: "light",
});

export const PICTURE_SPECS: readonly PictureSpec[] = [STANDARD_PICTURE];

export interface ResolvedPicture {
  readonly spec: PictureSpec;
  readonly model: PictureModel;
  readonly profile: string;
  /** 模型每个 `keys` 的生效区间（解析时补全，缺一项即是缺陷）。 */
  readonly intervals: Readonly<Partial<Record<PictureKey, PictureInterval>>>;
}

/**
 * 规格在某尺寸、某构图上的生效区间：透明留空用 `subject_profile`，铺满按尺寸覆盖再回落到默认区间名。模型、区间名都须已
 * 登记（合格测试保证，这里取不到即是缺陷，抛错）。
 */
export function resolvePicture(spec: PictureSpec, size: SizeKey, composition: Composition = "SCENE"): ResolvedPicture {
  const model = PICTURE_MODELS.get(spec.model);
  const profile = composition === "SUBJECT" ? spec.subject_profile : (spec.by_size[size]?.profile ?? spec.profile);
  const found = model.profiles[profile];
  if (found === undefined) throw new RangeError(`picture model ${model.key} has no profile ${profile}`);
  return { spec, model, profile, intervals: { ...found.base, ...found.by_size[size] } };
}

export interface PictureAssessment {
  readonly resolved: ResolvedPicture;
  /** 全部读数（都量；进不进损失看模型的 `keys`）。 */
  readonly values: PictureValues;
  /** 进损失的每项：越界量 ÷ 尺度（在区间内为 0）。 */
  readonly gaps: Readonly<Partial<Record<PictureKey, number>>>;
  /** 两位小数。 */
  readonly loss: number;
  /** 未取整的损失（回环比较进步用，免得取整把小进步判成 0 或 0.01）。 */
  readonly raw_loss: number;
  readonly hit: boolean;
  /** 不进任何模型损失的读数：可选色（两位小数）。 */
  readonly recorded: { readonly choice: number };
}

/** 越界量 ÷ 尺度。 */
export function pictureGap(value: number, [lo, hi]: PictureInterval, scale: number): number {
  return Math.max(0, lo - value, value - hi) / scale;
}

/** 区间与尺度：模型登记时的合格测试保证都在，取不到即是缺陷。 */
function intervalOf(resolved: ResolvedPicture, key: PictureKey): PictureInterval {
  const interval = resolved.intervals[key];
  if (interval === undefined) throw new RangeError(`${resolved.model.key}: no interval for ${key}`);
  return interval;
}
function scaleOf(model: PictureModel, key: PictureKey): number {
  const scale = model.scale[key];
  if (scale === undefined) throw new RangeError(`${model.key}: no scale for ${key}`);
  return scale;
}

/** 由读数按规格算越界、损失与命中（回环每一步都用它）。 */
export function judgePicture(
  values: PictureValues,
  choice: number,
  size: ArtSize,
  spec = STANDARD_PICTURE,
): PictureAssessment {
  const resolved = resolvePicture(spec, size.key, size.composition);
  const keys = resolved.model.keys;
  const gaps = Object.fromEntries(
    keys.map((k) => [k, pictureGap(values[k], intervalOf(resolved, k), scaleOf(resolved.model, k))]),
  ) as Partial<Record<PictureKey, number>>;
  const raw = keys.reduce((sum, k) => sum + (gaps[k] as number), 0);
  const loss = Math.round(raw * 100) / 100;
  return { resolved, values, gaps, loss, raw_loss: raw, hit: keys.every((k) => gaps[k] === 0), recorded: { choice } };
}

/** 量一张画（原件网格 + 规整保真分）并按规格判命中、算损失。 */
export function assessPicture(
  grid: Grid,
  size: ArtSize,
  fidelity: number,
  spec = STANDARD_PICTURE,
  games?: number,
): PictureAssessment {
  const r = pictureReadings(grid, size.smax, games);
  const values: PictureValues = {
    narrow: r.narrow,
    occluded_share: r.occludedShare,
    noise: r.noise,
    fidelity: Math.round(fidelity * 1000) / 1000,
    top_region: r.topRegion,
    row_colors: r.rowColors,
    ...choiceValues(r.bandChoice),
    big_share: r.bigShare,
  };
  return judgePicture(values, r.choice, size, spec);
}

/** 分段可选色 → 各段的键。 */
export function choiceValues(bands: readonly number[]): Record<ChoiceKey, number> {
  if (bands.length !== CHOICE_KEYS.length)
    throw new RangeError(`expected ${CHOICE_KEYS.length} bands, got ${bands.length}`);
  return Object.fromEntries(CHOICE_KEYS.map((k, b) => [k, bands[b] as number])) as Record<ChoiceKey, number>;
}

/** 合格测试（B2-0006 §8.4）的结构部分：返回问题清单，空即合格。 */
export function pictureModelProblems(model: PictureModel, specs: readonly PictureSpec[]): string[] {
  const problems: string[] = [];
  for (const k of model.keys) {
    const scale = model.scale[k];
    if (scale === undefined || !(scale > 0)) problems.push(`${model.key}: scale of ${k} must be > 0, got ${scale}`);
  }
  for (const [name, profile] of Object.entries(model.profiles)) {
    const sizes = Object.keys(profile.by_size);
    for (const s of sizes)
      if (!SIZE_KEYS.includes(s as SizeKey)) problems.push(`${model.key}.${name}: unknown size ${s}`);
    for (const size of SIZE_KEYS) {
      const intervals = { ...profile.base, ...profile.by_size[size] };
      for (const k of model.keys) {
        const interval = intervals[k];
        if (interval === undefined) {
          problems.push(`${model.key}.${name}.${size}.${k}: no interval`);
          continue;
        }
        const [lo, hi] = interval;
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
    if (model.profiles[spec.subject_profile] === undefined)
      problems.push(`spec ${spec.key}: unknown subject profile ${spec.subject_profile}`);
  }
  return problems;
}
