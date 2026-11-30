// 画作管线（B2-0005 §4）：一张候选图 → 按预设的构图取景（单主体：去背景、主体包围盒扩到预设宽高比；铺满：不去背景、
// 取中心最大裁切框）→ 多切法切格（3 × 3 种亚格平移，取像素一致率最高的一种）→ 颜色数超过上限时按「色差 × 边界
// 惩罚」合并到上限（`mergeToN`）→ 准入（颜色数低于下限即「颜色不足」）。纯函数：同样的字节与预设得到同样的评估
// （可 JSON 序列化，作编排步骤的检查点）。
import { decodePng, PngError, type RgbaImage } from "@erp4/sdk/png";
import { PALETTE } from "../../shared/palette.ts";
import { accentColors, admissionChecks, type Check, failedChecks } from "./admission.ts";
import { deltaE2000, rgbToLab } from "./color.ts";
import {
  agreement,
  BACKGROUND_DELTA,
  type Background,
  CUT_SHIFTS,
  detectBackground,
  EDGE_PURITY_MIN,
  excludedColors,
  type Frame,
  type Grid,
  type Labels,
  labelImage,
  labOfHex,
  SCENE_EDGE_PURITY_MAX,
  SUBJECT_SHARE_MIN,
  sceneFrame,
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
  /** 四边主导色：单主体时是要去掉的背景，铺满时用来判「画成了单主体留白图」；图片无法读取时为 null。 */
  readonly background: Background | null;
  /** 不参与映射的近背景调色板色（键；只有单主体有）。 */
  readonly excluded: readonly string[];
  /** 主体像素占画面的比例（只有单主体有）；没走到这一步时为 null。 */
  readonly subject_share: number | null;
  /** 取景框（不平移时）；没走到这一步时为 null。 */
  readonly frame: Frame | null;
  /** 各切法，按 `CUT_SHIFTS` 的次序。 */
  readonly cuts: readonly CutReading[];
  /** 选用的切法与规整结果；没走到切格时为 null。 */
  readonly chosen: {
    readonly shift: readonly [number, number];
    /** 合并后的网格。 */
    readonly grid: Grid;
    /** 量化后（合并前）的颜色数。 */
    readonly quantized_colors: number;
    /** 合并明细（颜色数不超上限时为空）。 */
    readonly merges: readonly MergeStep[];
    /** 保真分：合并后的像素一致率（v1 口径），只进报告与挑选、不拦截。 */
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
const MAGENTA_LAB = rgbToLab(255, 0, 255);
const WHITE_LAB = rgbToLab(255, 255, 255);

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

/** 铺满构图被画成了单主体留白图时的原因（四边主导色占边缘 ≥ 90% 且是品红、近白或透明），否则为 null。 */
function cutoutProblem(background: Background): string | null {
  if (background.purity < SCENE_EDGE_PURITY_MAX) return null;
  let what: string | null = null;
  if (background.kind === "TRANSPARENT") what = "透明";
  else {
    const lab = labOfHex(background.hex);
    if (deltaE2000(lab, MAGENTA_LAB) <= BACKGROUND_DELTA) what = `品红（${background.hex}）`;
    else if (deltaE2000(lab, WHITE_LAB) <= BACKGROUND_DELTA) what = `近白（${background.hex}）`;
  }
  return what === null
    ? null
    : `画成了单主体留白图：四边主导色${what}占边缘 ${percent(background.purity)}，铺满构图要求低于 ${percent(SCENE_EDGE_PURITY_MAX)}`;
}

/** 同 `assessImage`，输入已解码的像素。 */
export function assessPixels(image: RgbaImage, size: ArtSize): Assessment {
  // 1–2 背景与取景。
  const background = detectBackground(image);
  let labels: Labels;
  let frame: Frame;
  let excluded: string[] = [];
  let subjectShare: number | null = null;
  if (size.composition === "SUBJECT") {
    if (background.purity < EDGE_PURITY_MIN)
      return rejected(
        size,
        { background },
        `背景不是纯色：边缘与主导色同色的比例 ${percent(background.purity)}，至少 ${percent(EDGE_PURITY_MIN)}`,
      );
    const excludedIndexes = excludedColors(background);
    excluded = excludedIndexes.map(keyOf);
    labels = labelImage(image, background, excludedIndexes);
    const subject = subjectBox(labels);
    subjectShare = subject === null ? 0 : subject.pixels / (image.width * image.height);
    if (subject === null || subjectShare < SUBJECT_SHARE_MIN)
      return rejected(
        size,
        { background, excluded, subject_share: subjectShare },
        `主体太小：占画面 ${percent(subjectShare)}，至少 ${percent(SUBJECT_SHARE_MIN)}`,
      );
    frame = subjectFrame(subject.box, size.width, size.height);
  } else {
    const cutout = cutoutProblem(background);
    if (cutout !== null) return rejected(size, { background }, cutout);
    labels = labelImage(image, null, []);
    frame = sceneFrame(image.width, image.height, size.width, size.height);
  }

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
  // 5 准入。
  const checks = admissionChecks(merged.grid, size);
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
      grid: merged.grid,
      quantized_colors: pick.reading.colors,
      merges: merged.steps,
      fidelity: agreement(labels, pick.shifted, merged.grid, merged.recolor),
      accents: accentColors(merged.grid, size),
    },
    checks,
    problems: failedChecks(checks),
  };
}

/** 网格的颜色数。 */
const colorsOf = (grid: Grid) => new Set(grid.rows.join("").replaceAll(".", "")).size;

/**
 * 挑选（B2-0005 §3）：准入通过的候选里「颜色数多（可合并的余地大）→ 保真分高 → 序号小」的一张；都不通过时为 null。
 */
export function chooseCandidate(assessments: readonly Assessment[]): number | null {
  let best: { index: number; colors: number; fidelity: number } | null = null;
  assessments.forEach((a, index) => {
    if (a.problems.length > 0 || a.chosen === null) return;
    const colors = colorsOf(a.chosen.grid);
    const fidelity = a.chosen.fidelity;
    if (best === null || colors > best.colors || (colors === best.colors && fidelity > best.fidelity))
      best = { index, colors, fidelity };
  });
  return best === null ? null : (best as { index: number }).index;
}

/**
 * 生图提示词（B2-0005 §3）：17×18 用单主体模板（品红纯色背景、四周留边），其余用铺满场景模板；颜色数 P 取该预设颜色
 * 区间的上限（R25、R43）。场景模板要求恰好 P 种互相分明的平涂色、天空 / 地面 / 主要物体各 2–3 个色调、背景分层
 * （RS-04：通用生图大尺寸只用到上限一半多的颜色）。
 */
export function artPrompt(subjectEn: string, styleHint: string | undefined, size: ArtSize): string {
  const subject = styleHint === undefined ? subjectEn : `${subjectEn}, ${styleHint}`;
  const p = size.colors.max;
  if (size.composition === "SUBJECT")
    return [
      `${subject}. Pixel-art style flat icon of a single simple subject for a ${size.width}x${size.height} bead grid,`,
      "drawn in large blocks (about 9x9 blocks across the whole canvas), centered,",
      "the subject filling about 70% of the canvas with an empty margin on all sides,",
      "on a plain solid magenta (#FF00FF) background: one flat color, no gradient, no shadow, no ground, no frame.",
      `Use exactly ${p} distinct flat colors in bold, clearly separated color blocks, no gradients or soft shading,`,
      "a dark outline one block thick, no text, no tiny details, no faces or eyes, no dense dots, no holes.",
    ].join("\n");
  return [
    `${subject}. Pixel-art style flat scene for a ${size.width}x${size.height} bead grid, filling the entire canvas edge to edge,`,
    `drawn in large blocks (about ${Math.ceil(size.width / 2)}x${Math.ceil(size.height / 2)} blocks across the whole canvas): a few big objects overlapping`,
    "a layered background (far, middle and near bands such as sky, hills, ground or water), no empty space, no border.",
    `Use exactly ${p} distinct flat colors in total including the background, every one clearly different from the others:`,
    "give the sky, the ground and each main object two or three distinct tones each (light, mid and dark flat areas),",
    "so the whole palette is used; bold, clearly separated color blocks, every color covering a visible area,",
    "no gradients or soft shading, dark outlines one block thick, no text, no tiny details, no faces or eyes, no dense dots.",
  ].join("\n");
}
