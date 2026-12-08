// 画面模型与画面规格（B2-0006 §8，R62、R65）：指标定义固定在代码（`shared/features/picture.ts`），指标区间是模型里带版本
// 的数据；规格只选区间名。损失 = 进损失各项的越界量 ÷ 尺度之和（约束违反度），命中 = 这些项都在区间内。模型声明自己
// 进损失的项（`keys`），不进损失的读数只记录。现行模型只有一个（`PICTURE_MODEL`，普通常量，不登记：ADR-0027 §10），
// 身份 `picture_model/key@版本` 写进画作属性与报告；换口径即换名（读数不再与旧件可比）。
import { AREA_BINS, CHOICE_BANDS, pictureReadings } from "../../../shared/features/index.ts";
import { PALETTE_SIZE } from "../../../shared/limits.ts";
import { SIZE_KEYS, type SizeKey } from "../../../shared/sizes.ts";
import type { Grid } from "../image.ts";
import { referenceDistances } from "../reference.ts";
import type { ArtSize, Composition } from "../sizes.ts";
import { ART_CELLS_MAX } from "../sizes.ts";
import { styleOf } from "../style.ts";
import { textureOf } from "../texture.ts";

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
  "locked",
  "leak",
  "mean_region",
  "pattern_kl",
  "area_w1",
  "flat_noise",
  "eff_colors",
  "mirror",
  "edge_de",
  "hard_edges",
] as const;
export type PictureKey = (typeof PICTURE_KEYS)[number];
/** 读数；保真分没有原图可比时缺项（程序生图，B2-0016 §2），缺项不进损失。 */
export type PictureValues = Readonly<Record<Exclude<PictureKey, "fidelity">, number> & { fidelity: number | null }>;
export type PictureInterval = readonly [number, number];
export type PictureIntervals = Readonly<Partial<Record<PictureKey, PictureInterval>>>;

/** 分段可选色的键，开局在前（与 `CHOICE_BANDS` 一一对应）。 */
export const CHOICE_KEYS = ["choice_1", "choice_2", "choice_3", "choice_4", "choice_5"] as const;
if (CHOICE_KEYS.length !== CHOICE_BANDS) throw new Error("CHOICE_KEYS must match CHOICE_BANDS");
export type ChoiceKey = (typeof CHOICE_KEYS)[number];
export const isChoiceKey = (key: PictureKey): key is ChoiceKey => (CHOICE_KEYS as readonly string[]).includes(key);

/** 局部模式 KL 散度的值域上限：平滑后最大约 ln(窗数)，38×52 约 7.6，取整到 20 留余量。 */
const PATTERN_KL_MAX = 20;

/** 边界平均色差的值域上限：CIEDE2000 在 sRGB 里最大约 120，取 150 留余量。 */
const EDGE_DE_MAX = 150;

/** 每项的值域（合格测试用）：每行颜色数、分段可选色与有效色数是颜色数，平均区域面积是珠数，边界平均色差是色差，其余都是比例。 */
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
  locked: [0, 1],
  leak: [0, 1],
  mean_region: [0, ART_CELLS_MAX],
  pattern_kl: [0, PATTERN_KL_MAX],
  area_w1: [0, AREA_BINS],
  flat_noise: [0, 1],
  eff_colors: [0, PALETTE_SIZE],
  mirror: [0, 1],
  edge_de: [0, EDGE_DE_MAX],
  hard_edges: [0, 1],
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

/** `p3` 的分段可选色下沿：38 宽两档按下表，小尺寸按格子少乘系数（小尺寸格子少，可选色随之变少）。 */
const P3_CHOICE_FLOOR = [2.9, 4.5, 4.8, 4.7, 3.0] as const;
const choiceFloors = (factor: number): PictureIntervals =>
  Object.fromEntries(
    CHOICE_KEYS.map((k, b) => [k, [Math.round((P3_CHOICE_FLOOR[b] as number) * factor * 10) / 10, PALETTE_SIZE]]),
  );
/**
 * 38×42 按旧竞品 38 宽原图 21 张标定（版本 5 的区间，等 38×52 稳定后再定）（B2-0006 §9.1，竞品只作参考、是可调的目标）：每项区间取到只让少数离群图出界，
 * 整体让竞品 18 / 21 张命中（参考分布距离按留一法量）。平均区域面积 5.5–11.5 珠；孤立像素率加下沿 0.02（竞品有 2–7%
 * 的单珠点缀，我方插画中位约 1.5%，太干净）；与竞品的局部模式 KL 散度、区域面积分布距离与平坦区孤点占比只设上沿，
 * 当守卫：随机色块加撒点能把其余各项凑进区间，这三项会显著变大。小尺寸没有竞品样本，这几项不限、孤立像素率只有上沿。
 */
const RIVAL_38X42: PictureIntervals = {
  mean_region: [5.5, 11.5],
  noise: [0.02, 0.1],
  pattern_kl: [0, 0.09],
  area_w1: [0, 1.5],
  flat_noise: [0, 0.32],
};
/** 没有竞品样本的尺寸与入门画：参考分布距离、平坦区孤点占比与画风四项不限。 */
const NO_REFERENCE: PictureIntervals = {
  pattern_kl: [0, PATTERN_KL_MAX],
  area_w1: [0, AREA_BINS],
  flat_noise: [0, 1],
  row_colors: [0, PALETTE_SIZE],
  eff_colors: [0, PALETTE_SIZE],
  mirror: [0, 1],
  edge_de: [0, EDGE_DE_MAX],
  hard_edges: [0, 1],
};
/**
 * 38×52 按竞品 38×52 画作 112 张标定（B2-0006 §9.1，版本 6）：关卡 5–60、300–330 共 81 张定区间，150–180 共 31 张
 * 留作验证。每项区间只让标定集里一两张极端图出界；整体命中标定集 69 / 81、留出集 30 / 31。程序链路与插画各 8–11 张作
 * 对照，各自只有 0–2 张命中：对称模板被左右镜像率拦下，色块大而均的被有效色数与每行颜色数拦下，撒点的被孤立像素率与
 * 参考分布距离拦下。竞品只作参考，区间是可调的目标。
 * 版本 7 加硬边占比上限：标定集 76 / 81、留出集 30 / 31 在内；比竞品略严，因为目标是比竞品清楚（硬边铺满的背景抢主体）。
 */
const RIVAL_38X52: PictureIntervals = {
  choice_1: [2.4, PALETTE_SIZE],
  choice_2: [4.7, PALETTE_SIZE],
  choice_3: [5, PALETTE_SIZE],
  choice_4: [4.6, PALETTE_SIZE],
  choice_5: [3, PALETTE_SIZE],
  big_share: [0, 0.55],
  mean_region: [4.3, 14.5],
  occluded_share: [0.75, 1],
  noise: [0.019, 0.13],
  pattern_kl: [0, 0.15],
  area_w1: [0, 1.35],
  flat_noise: [0, 0.36],
  row_colors: [4.4, PALETTE_SIZE],
  eff_colors: [7, PALETTE_SIZE],
  mirror: [0, 0.55],
  edge_de: [37, 62],
  hard_edges: [0, 0.68],
};
const P3_RICH_BY_SIZE: Readonly<Record<SizeKey, PictureIntervals>> = {
  s17x18: { ...NOISE_BY_SIZE.s17x18, ...choiceFloors(0.67) },
  s24x28: { ...NOISE_BY_SIZE.s24x28, ...choiceFloors(0.84) },
  s30x32: { ...NOISE_BY_SIZE.s30x32, ...choiceFloors(0.89) },
  s38x42: { ...RIVAL_38X42, ...choiceFloors(1) },
  s38x52: RIVAL_38X52,
};
const NO_CHOICE_FLOOR: PictureIntervals = Object.fromEntries(CHOICE_KEYS.map((k) => [k, [0, PALETTE_SIZE]]));

/**
 * `p3` 版本 1（B2-0006 §8.9，R65）：可选色按层取量——把画面层模拟按进度分 5 段，每段的可选色各有下沿（两头低、中间
 * 高）；大片色块改量「超过 2 车的块合计占比」。下沿与上沿参考竞品 38×52 原图 19 张的分布（约在 P25 与中位之间，
 * 竞品只作参考），是可调的目标；尺度取能让一段差 0.5 色就明显进损失的量。窄口率、最大块、每行颜色数只记录。
 * 版本 2：加只记录的画面锁读数 `locked`、`leak`（§8.10，R67），区间与损失不变。
 * 版本 3：锁读数改为开局区口径（深锁），区间与损失不变。
 * 版本 4：平均区域面积进损失；38 宽两档的平均区域面积与孤立像素率（加下沿）按竞品基准定区间（§9.1）。
 * 版本 5：局部模式 KL 散度（改双向）、区域面积分布距离、平坦区孤点占比进损失（38 宽两档作上限守卫）；38 宽各区间按
 * 竞品命中 18 / 21 重标（分段可选色下沿、大区域占比上沿放宽）；评估器的画面层模拟改 256 局（`EVALUATE_GAMES`）。
 * 版本 6：调色板换成竞品 51 色；38×52 按竞品 112 张重标（参考分布换成新标定集合并），每行颜色数进损失，新增有效色数、
 * 左右镜像率、边界平均色差进损失（画风，`style.ts`）；其他尺寸这几项不限。
 * 版本 7：硬边占比进损失（画风，38×52 设上限，其他尺寸不限）：背景铺满明暗硬边时主体跳不出来（§9.1）。
 */
export const PICTURE_MODEL: PictureModel = Object.freeze<PictureModel>({
  key: "p3",
  version: 7,
  title: "画面 p3",
  keys: [
    ...CHOICE_KEYS,
    "big_share",
    "mean_region",
    "occluded_share",
    "noise",
    "pattern_kl",
    "area_w1",
    "flat_noise",
    "row_colors",
    "eff_colors",
    "mirror",
    "edge_de",
    "hard_edges",
    "fidelity",
  ],
  profiles: Object.freeze<Record<string, PictureProfile>>({
    rich: {
      title: "丰富",
      base: {
        big_share: [0, 0.45],
        mean_region: [0, ART_CELLS_MAX],
        occluded_share: [0.8, 1],
        noise: [0, 0.1],
        ...NO_REFERENCE,
        fidelity: [0.8, 1],
      },
      by_size: P3_RICH_BY_SIZE,
    },
    light: {
      title: "轻",
      // 入门画只管「不碎、切得准」：可选色、大块与遮挡都不限。
      base: {
        ...NO_CHOICE_FLOOR,
        big_share: [0, 1],
        mean_region: [0, ART_CELLS_MAX],
        occluded_share: [0, 1],
        noise: [0, 0.1],
        ...NO_REFERENCE,
        fidelity: [0.8, 1],
      },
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
    mean_region: 2.5,
    occluded_share: 0.036,
    noise: 0.019,
    pattern_kl: 0.02,
    area_w1: 0.25,
    flat_noise: 0.05,
    row_colors: 0.3,
    eff_colors: 0.5,
    mirror: 0.05,
    edge_de: 3,
    hard_edges: 0.03,
    fidelity: 0.05,
  }),
});

/** 画面模型的身份文本（报告用）。 */
export const pictureModelRef = (model: Pick<PictureModel, "key" | "version">): string =>
  `picture_model/${model.key}@${model.version}`;

export interface PictureSpec {
  readonly key: string;
  readonly title: string;
  readonly profile: string;
  readonly by_size: Readonly<Partial<Record<SizeKey, { readonly profile: string }>>>;
  /** 透明留空的画用的区间名（与尺寸无关，B2-0006 §8.8）。 */
  readonly subject_profile: string;
}

/** 预设（首版只有一个，`art_generate` 与 `art_select` 都用它）。 */
export const STANDARD_PICTURE: PictureSpec = Object.freeze({
  key: "standard",
  title: "标准",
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
 * 规格在某尺寸、某构图上的生效区间：透明留空用 `subject_profile`，铺满按尺寸覆盖再回落到默认区间名。区间名须在模型里
 * （合格测试保证，这里取不到即是缺陷，抛错）。
 */
export function resolvePicture(spec: PictureSpec, size: SizeKey, composition: Composition = "SCENE"): ResolvedPicture {
  const model = PICTURE_MODEL;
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
  // 缺项（值为 null）不进损失、不影响命中。
  const keys = resolved.model.keys.filter((k) => values[k] !== null);
  const gaps = Object.fromEntries(
    keys.map((k) => [k, pictureGap(values[k] as number, intervalOf(resolved, k), scaleOf(resolved.model, k))]),
  ) as Partial<Record<PictureKey, number>>;
  const raw = keys.reduce((sum, k) => sum + (gaps[k] as number), 0);
  const loss = Math.round(raw * 100) / 100;
  return { resolved, values, gaps, loss, raw_loss: raw, hit: keys.every((k) => gaps[k] === 0), recorded: { choice } };
}

/** 量一张画（原件网格 + 规整保真分，没有原图时为 null）并按规格判命中、算损失。 */
export function assessPicture(
  grid: Grid,
  size: ArtSize,
  fidelity: number | null,
  spec = STANDARD_PICTURE,
  games?: number,
): PictureAssessment {
  const r = pictureReadings(grid, size.smax, games);
  const texture = textureOf(grid);
  const reference = referenceDistances(grid);
  const style = styleOf(grid);
  const values: PictureValues = {
    narrow: r.narrow,
    occluded_share: r.occludedShare,
    noise: r.noise,
    fidelity: fidelity === null ? null : Math.round(fidelity * 1000) / 1000,
    top_region: r.topRegion,
    row_colors: r.rowColors,
    ...choiceValues(r.bandChoice),
    big_share: r.bigShare,
    locked: r.locked,
    leak: r.leak,
    mean_region: texture.meanRegion,
    pattern_kl: reference.patternKl,
    area_w1: reference.areaW1,
    flat_noise: texture.flatNoise,
    eff_colors: style.effColors,
    mirror: style.mirror,
    edge_de: style.edgeDe,
    hard_edges: style.hardEdges,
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
