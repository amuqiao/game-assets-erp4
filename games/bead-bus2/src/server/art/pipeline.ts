// 画作管线（B2-0005 §4）：一张候选图（生图一律透明背景，R63）→ 去背景、前景包围盒扩到预设宽高比 → 多切法切格
// （3 × 3 种亚格平移，取像素一致率最高的一种）→ 颜色数超过停止值时按「色差 × 边界惩罚」合并（`mergeToN`；留空停在
// 上限，铺满停在上限 − 2，给纹路留色）→ 铺满时空格补纹路（`fillBackdrop`）→ 准入。纯函数：同样的字节与预设得到同样的
// 评估（可 JSON 序列化，作编排步骤的检查点）。
import { decodePng, PngError, type RgbaImage } from "@erp4/sdk/png";
import { PALETTE } from "../../shared/palette.ts";
import { accentColors, admissionChecks, type Check, failedChecks } from "./admission.ts";
import { BACKDROP_COLORS, type Backdrop, fillBackdrop } from "./backdrop.ts";
import {
  agreement,
  type Background,
  CUT_SHIFTS,
  detectBackground,
  EDGE_PURITY_MIN,
  excludedColors,
  type Frame,
  type Grid,
  labelImage,
  SUBJECT_SHARE_MIN,
  shiftFrame,
  subjectBox,
  subjectFrame,
  voteGrid,
} from "./image.ts";
import { type MergeStep, mergeToN } from "./merge.ts";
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
  /** 四边主导色（要去掉的背景）；图片无法读取时为 null。 */
  readonly background: Background | null;
  /** 不参与映射的近背景调色板色（键）。 */
  readonly excluded: readonly string[];
  /** 前景像素占画面的比例；没走到这一步时为 null。 */
  readonly subject_share: number | null;
  /** 取景框（不平移时）；没走到这一步时为 null。 */
  readonly frame: Frame | null;
  /** 各切法，按 `CUT_SHIFTS` 的次序。 */
  readonly cuts: readonly CutReading[];
  /** 选用的切法与规整结果；没走到切格时为 null。 */
  readonly chosen: {
    readonly shift: readonly [number, number];
    /** 最终网格：留空时是合并后的网格，铺满时是补纹路后的网格。 */
    readonly grid: Grid;
    /** 前景网格（合并后、补纹路前；空格为背景）。 */
    readonly foreground: Grid;
    /** 补纹路（只有铺满）；纹路补不上时为 null，原因在 `problems`。 */
    readonly backdrop: Backdrop | null;
    /** 量化后（合并前）的颜色数。 */
    readonly quantized_colors: number;
    /** 合并明细（颜色数不超上限时为空）。 */
    readonly merges: readonly MergeStep[];
    /** 保真分：前景的像素一致率（合并后、补纹路前，R63），只进报告与挑选、不拦截。 */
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
  // 1–2 背景与取景：两种构图都是透明前景（R63）。
  const background = detectBackground(image);
  if (background.purity < EDGE_PURITY_MIN)
    return rejected(
      size,
      { background },
      `背景不是纯色：边缘与主导色同色的比例 ${percent(background.purity)}，至少 ${percent(EDGE_PURITY_MIN)}`,
    );
  const excludedIndexes = excludedColors(background);
  const excluded = excludedIndexes.map(keyOf);
  const labels = labelImage(image, background, excludedIndexes);
  const subject = subjectBox(labels);
  const subjectShare = subject === null ? 0 : subject.pixels / (image.width * image.height);
  if (subject === null || subjectShare < SUBJECT_SHARE_MIN)
    return rejected(
      size,
      { background, excluded, subject_share: subjectShare },
      `主体太小：占画面 ${percent(subjectShare)}，至少 ${percent(SUBJECT_SHARE_MIN)}`,
    );
  const frame: Frame = subjectFrame(subject.box, size.width, size.height);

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

  // 4 收颜色数：超过停止值才合并，合并到停止值；不因珠子少而合并。铺满给纹路留至少 2 色。
  const filled = size.composition === "SCENE";
  const merged = mergeToN(pick.grid, filled ? size.colors.max - BACKDROP_COLORS.min : size.colors.max);
  const fidelity = agreement(labels, pick.shifted, merged.grid, merged.recolor);
  // 5 补纹路（铺满）。
  const painted = filled ? fillBackdrop(merged.grid, size, fidelity) : null;
  const backdrop = painted !== null && "backdrop" in painted ? painted.backdrop : null;
  const grid = backdrop?.grid ?? merged.grid;
  // 6 准入。纹路补不上时不再判空格（必然不过），只报纹路的原因。
  const checks = admissionChecks(grid, size);
  const problems =
    painted !== null && "problem" in painted
      ? [painted.problem, ...failedChecks(checks.filter((c) => c.id !== "EMPTY" && c.id !== "COLORS"))]
      : failedChecks(checks);
  return {
    size: size.key,
    composition: size.composition,
    background,
    excluded,
    subject_share: subjectShare,
    frame,
    cuts: tried.map((t) => t.reading),
    chosen: {
      shift: pick.reading.shift,
      grid,
      foreground: merged.grid,
      backdrop,
      quantized_colors: pick.reading.colors,
      merges: merged.steps,
      fidelity,
      accents: accentColors(grid, size),
    },
    checks,
    problems,
  };
}

/**
 * 挑选（B2-0005 §3，R61）：准入通过的候选里「保真分高（按格子最干净）→ 序号小」的一张；都不通过时为 null。
 * 评审读数（如可读性）不参与挑选（§3.12）。
 */
export function chooseCandidate(assessments: readonly Assessment[]): number | null {
  let best: { index: number; fidelity: number } | null = null;
  assessments.forEach((a, index) => {
    if (a.problems.length > 0 || a.chosen === null) return;
    const fidelity = a.chosen.fidelity;
    if (best === null || fidelity > best.fidelity) best = { index, fidelity };
  });
  return best === null ? null : (best as { index: number }).index;
}
