// 画作管线（B2-0005 §4）：一张候选图 → 取景（留空：透明背景，去背景、前景包围盒扩到预设宽高比；铺满：不透明整张插画，
// 不去背景、整图居中裁成宽高比，带透明像素即拒收，R63）→ 多切法切格（3 × 3 种亚格平移，取像素一致率最高的一种）→
// 颜色数超过上限时按「色差 × 边界惩罚」合并到上限（`mergeToN`）→ 准入。纯函数：同样的字节与预设得到同样的评估（可 JSON
// 序列化，作编排步骤的检查点）。挑选（`chooseCandidate`）在全部候选上按画面规格排（R62）。
import { decodePng, PngError, type RgbaImage } from "@erp4/sdk/png";
import { PALETTE } from "../../shared/palette.ts";
import { accentColors, admissionChecks, type Check, failedChecks } from "./admission.ts";
import {
  agreement,
  type Background,
  CUT_SHIFTS,
  centerFrame,
  detectBackground,
  EDGE_PURITY_MIN,
  excludedColors,
  type Frame,
  type Grid,
  type Labels,
  labelImage,
  SUBJECT_SHARE_MIN,
  shiftFrame,
  subjectBox,
  subjectFrame,
  transparentPixels,
  voteGrid,
} from "./image.ts";
import { type MergeStep, mergeToN } from "./merge.ts";
import { assessPicture } from "./picture/index.ts";
import type { ArtSize, Composition } from "./sizes.ts";

/** 一种切法的读数。 */
export interface CutReading {
  /** 亚格平移（以 1/3 格计）。 */
  readonly shift: readonly [number, number];
  /** 像素一致率（合并前）。 */
  readonly agreement: number;
  readonly beads: number;
  /** 量化后（合并前）的颜色数。 */
  readonly colors: number;
}

export interface Assessment {
  /** 预设键。 */
  readonly size: string;
  readonly composition: Composition;
  /** 四边主导色（要去掉的背景）；铺满不去背景、或图片无法读取时为 null。 */
  readonly background: Background | null;
  /** 不参与映射的近背景调色板色（键）。 */
  readonly excluded: readonly string[];
  /** 前景像素占画面的比例；铺满不量、或没走到这一步时为 null。 */
  readonly subject_share: number | null;
  /** 取景框（不平移时）；没走到这一步时为 null。 */
  readonly frame: Frame | null;
  /** 各切法，按 `CUT_SHIFTS` 的次序。 */
  readonly cuts: readonly CutReading[];
  /** 选用的切法与规整结果；没走到切格时为 null。 */
  readonly chosen: {
    readonly shift: readonly [number, number];
    /** 合并后的网格（原件）。 */
    readonly grid: Grid;
    /** 量化后（合并前）的颜色数。 */
    readonly quantized_colors: number;
    /** 合并明细（颜色数不超上限时为空）。 */
    readonly merges: readonly MergeStep[];
    /** 保真分：合并后网格的像素一致率（留空只算前景），不拦截，进画面规格的损失。 */
    readonly fidelity: number;
    /** 点缀色：珠子数 < 该预设 Smax 的颜色。 */
    readonly accents: readonly { readonly key: string; readonly beads: number }[];
  } | null;
  /** 准入逐条；没有切出网格时为空。 */
  readonly checks: readonly Check[];
  /** 不准入的原因，一条一句；空表示准入。 */
  readonly problems: readonly string[];
}

const keyOf = (i: number) => (PALETTE[i] as (typeof PALETTE)[number]).key;
const percent = (v: number) => `${Math.round(v * 1000) / 10}%`;
const IDENTITY = PALETTE.map((_, i) => i);

/** 评估一张候选图（PNG 字节）对所选预设。 */
export function assessImage(bytes: Uint8Array, size: ArtSize): Assessment {
  let image: RgbaImage;
  try {
    image = decodePng(bytes);
  } catch (error) {
    if (error instanceof PngError) return rejected(size, {}, `图片无法读取（${error.code}）：${error.message}`);
    throw error;
  }
  return assessPixels(image, size);
}

function rejected(size: ArtSize, partial: Partial<Assessment>, problem: string): Assessment {
  return {
    size: size.key,
    composition: size.composition,
    background: null,
    excluded: [],
    subject_share: null,
    frame: null,
    cuts: [],
    chosen: null,
    checks: [],
    ...partial,
    problems: [problem],
  };
}

/** 同 `assessImage`，输入已解码的像素。 */
export function assessPixels(image: RgbaImage, size: ArtSize): Assessment {
  const framed = size.composition === "SUBJECT" ? subjectFraming(image, size) : filledFraming(image, size);
  if ("problem" in framed) return rejected(size, framed.partial, framed.problem);
  const { background, excluded, subject_share, labels, frame } = framed;

  // 3 多切法切格：像素一致率最高的一种（同分取 `CUT_SHIFTS` 里靠前的，不平移的排第一）。
  const tried = CUT_SHIFTS.map((shift) => {
    const shifted = shiftFrame(frame, size.width, size.height, shift);
    const grid = voteGrid(labels, shifted, size.width, size.height);
    const cells = grid.rows.join("").replaceAll(".", "");
    const reading: CutReading = {
      shift,
      agreement: agreement(labels, shifted, grid, IDENTITY),
      beads: cells.length,
      colors: new Set(cells).size,
    };
    return { reading, grid, shifted };
  });
  let pick = tried[0] as (typeof tried)[number];
  for (const t of tried) if (t.reading.agreement > pick.reading.agreement) pick = t;

  // 4 收颜色数：超过上限才合并，合并到上限；不因珠子少而合并。
  const merged = mergeToN(pick.grid, size.colors.max);
  const fidelity = agreement(labels, pick.shifted, merged.grid, merged.recolor);
  // 5 准入。
  const checks = admissionChecks(merged.grid, size);
  return {
    size: size.key,
    composition: size.composition,
    background,
    excluded,
    subject_share,
    frame,
    cuts: tried.map((t) => t.reading),
    chosen: {
      shift: pick.reading.shift,
      grid: merged.grid,
      quantized_colors: pick.reading.colors,
      merges: merged.steps,
      fidelity,
      accents: accentColors(merged.grid, size),
    },
    checks,
    problems: failedChecks(checks),
  };
}

type Framing =
  | {
      readonly background: Background | null;
      readonly excluded: readonly string[];
      readonly subject_share: number | null;
      readonly labels: Labels;
      readonly frame: Frame;
    }
  | { readonly problem: string; readonly partial: Partial<Assessment> };

/** 留空（1–2 背景与取景）：去掉四边主导色，前景包围盒扩到宽高比。 */
function subjectFraming(image: RgbaImage, size: ArtSize): Framing {
  const background = detectBackground(image);
  if (background.purity < EDGE_PURITY_MIN)
    return {
      partial: { background },
      problem: `背景不是纯色：边缘与主导色同色的比例 ${percent(background.purity)}，至少 ${percent(EDGE_PURITY_MIN)}`,
    };
  const excludedIndexes = excludedColors(background);
  const excluded = excludedIndexes.map(keyOf);
  const labels = labelImage(image, background, excludedIndexes);
  const subject = subjectBox(labels);
  const share = subject === null ? 0 : subject.pixels / (image.width * image.height);
  if (subject === null || share < SUBJECT_SHARE_MIN)
    return {
      partial: { background, excluded, subject_share: share },
      problem: `主体太小：占画面 ${percent(share)}，至少 ${percent(SUBJECT_SHARE_MIN)}`,
    };
  return {
    background,
    excluded,
    subject_share: share,
    labels,
    frame: subjectFrame(subject.box, size.width, size.height),
  };
}

/** 铺满（R63）：不透明整张插画，不去背景，整图居中裁成宽高比；有透明像素即拒收（不悄悄当成空格或某种颜色）。 */
function filledFraming(image: RgbaImage, size: ArtSize): Framing {
  const clear = transparentPixels(image);
  if (clear > 0)
    return {
      partial: {},
      problem: `铺满的图有 ${clear} 个透明像素（占 ${percent(clear / (image.width * image.height))}），应是不透明的整张插画`,
    };
  return {
    background: null,
    excluded: [],
    subject_share: null,
    labels: labelImage(image, null, []),
    frame: centerFrame(image.width, image.height, size.width, size.height),
  };
}

/**
 * 挑选（B2-0005 §3.2，R62 阶段 2）：准入通过的候选里按画面规格排——损失小 → 保真分高 → 序号小；都不通过时为 null。
 * 评审读数（如可读性）不参与挑选（§3.12）。
 */
export function chooseCandidate(assessments: readonly Assessment[], size: ArtSize): number | null {
  let best: { index: number; loss: number; fidelity: number } | null = null;
  assessments.forEach((a, index) => {
    if (a.problems.length > 0 || a.chosen === null) return;
    const { fidelity, grid } = a.chosen;
    const loss = assessPicture(grid, size, fidelity).loss;
    if (best === null || loss < best.loss || (loss === best.loss && fidelity > best.fidelity))
      best = { index, loss, fidelity };
  });
  return best === null ? null : (best as { index: number }).index;
}
