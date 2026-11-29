// 画作管线（B2-0005 §3）：一张候选图 → 去背景 → 裁剪 → 按目标曲线行推出的长边范围逐个试网格 → 合并颜色 →
// 取珠子数离行区间中心最近的网格 → 准入。纯函数：同样的字节与行得到同样的评估（可 JSON 序列化，作编排步骤的检查点）。
import { decodePng, PngError, type RgbaImage } from "@erp4/sdk/png";
import { type CurveRowSpec, rowBeads, rowGridSide, rowTier } from "../../shared/curve.ts";
import { PALETTE } from "../../shared/palette.ts";
import { admissionChecks, type Check, failedChecks } from "./admission.ts";
import {
  agreement,
  type Background,
  detectBackground,
  EDGE_PURITY_MIN,
  excludedColors,
  type Grid,
  gridSize,
  labelImage,
  SUBJECT_SHARE_MIN,
  subjectBox,
  voteGrid,
} from "./image.ts";
import { type Merge, mergeColors } from "./merge.ts";

/** 一个长边格数的读数。 */
export interface SizeReading {
  readonly side: number;
  readonly width: number;
  readonly height: number;
  /** 切不出（包围盒像素少于格数）时为 null。 */
  readonly beads: number | null;
  /** 合并后的颜色数；切不出时为 null。 */
  readonly colors: number | null;
  /** 珠子数是否落在行的珠子区间。 */
  readonly in_range: boolean;
}

export interface Assessment {
  /** 图片无法读取时为 null。 */
  readonly background: Background | null;
  /** 不参与映射的近背景调色板色（键）。 */
  readonly excluded: readonly string[];
  /** 主体像素占画面的比例；没走到这一步时为 null。 */
  readonly subject_share: number | null;
  readonly sizes: readonly SizeReading[];
  /** 选中的网格；没有任何长边让珠子数落在区间时为 null。 */
  readonly chosen: {
    readonly side: number;
    readonly grid: Grid;
    readonly merges: readonly Merge[];
    /** 保真分（像素一致率），只进报告。 */
    readonly agreement: number;
  } | null;
  /** 准入逐条；没有选中网格时为空。 */
  readonly checks: readonly Check[];
  /** 不准入的原因，一条一句；空表示准入。 */
  readonly problems: readonly string[];
}

const keyOf = (i: number) => (PALETTE[i] as (typeof PALETTE)[number]).key;
const percent = (v: number) => `${Math.round(v * 1000) / 10}%`;

const rejected = (partial: Partial<Assessment>, problem: string): Assessment => ({
  background: null,
  excluded: [],
  subject_share: null,
  sizes: [],
  chosen: null,
  checks: [],
  ...partial,
  problems: [problem],
});

/** 评估一张候选图（PNG 字节）对目标曲线行。 */
export function assessImage(bytes: Uint8Array, row: CurveRowSpec): Assessment {
  let image: RgbaImage;
  try {
    image = decodePng(bytes);
  } catch (error) {
    if (error instanceof PngError) return rejected({}, `图片无法读取（${error.code}）：${error.message}`);
    throw error;
  }
  return assessPixels(image, row);
}

/** 同 `assessImage`，输入已解码的像素。 */
export function assessPixels(image: RgbaImage, row: CurveRowSpec): Assessment {
  // 1 去背景：四边定主导色。
  const background = detectBackground(image);
  if (background.purity < EDGE_PURITY_MIN)
    return rejected(
      { background },
      `背景不是纯色：边缘与主导色同色的比例 ${percent(background.purity)}，至少 ${percent(EDGE_PURITY_MIN)}`,
    );
  const excludedIndexes = excludedColors(background);
  const excluded = excludedIndexes.map(keyOf);
  const labels = labelImage(image, background, excludedIndexes);

  // 2 裁剪：主体包围盒。
  const subject = subjectBox(labels);
  const subjectShare = subject === null ? 0 : subject.pixels / (image.width * image.height);
  if (subject === null || subjectShare < SUBJECT_SHARE_MIN)
    return rejected(
      { background, excluded, subject_share: subjectShare },
      `主体太小：占画面 ${percent(subjectShare)}，至少 ${percent(SUBJECT_SHARE_MIN)}`,
    );

  // 3–4 逐个长边：投票、合并。
  const tier = rowTier(row);
  const beadSpan = rowBeads(row);
  const tried: { reading: SizeReading; merged: ReturnType<typeof mergeColors> | null }[] = [];
  const sides = rowGridSide(row);
  for (let side = sides.min; side <= sides.max; side++) {
    const { width, height } = gridSize(subject.box, side);
    const voted = voteGrid(labels, subject.box, width, height);
    if (voted === null) {
      tried.push({ reading: { side, width, height, beads: null, colors: null, in_range: false }, merged: null });
      continue;
    }
    const merged = mergeColors(voted, tier.seats.min, row.colors.max);
    const beads = merged.grid.rows.join("").replaceAll(".", "").length;
    const colors = new Set(merged.grid.rows.join("").replaceAll(".", "")).size;
    tried.push({
      reading: { side, width, height, beads, colors, in_range: beads >= beadSpan.min && beads <= beadSpan.max },
      merged,
    });
  }
  const sizes = tried.map((t) => t.reading);

  // 5 取网格：珠子数在区间、离区间中心最近；同距取长边小的。
  const twiceCenter = beadSpan.min + beadSpan.max;
  let pick: (typeof tried)[number] | null = null;
  for (const t of tried) {
    if (!t.reading.in_range) continue;
    const d = Math.abs(2 * (t.reading.beads as number) - twiceCenter);
    if (pick === null || d < Math.abs(2 * (pick.reading.beads as number) - twiceCenter)) pick = t;
  }
  if (pick === null || pick.merged === null) {
    const seen = sizes.map((s) => `${s.side}→${s.beads ?? "切不出"}`).join("、");
    return rejected(
      { background, excluded, subject_share: subjectShare, sizes },
      `珠子数：没有任何长边让珠子数落在 ${beadSpan.min}–${beadSpan.max}（长边→珠子数：${seen}）`,
    );
  }

  // 6 准入。
  const grid = pick.merged.grid;
  const checks = admissionChecks(grid, row);
  return {
    background,
    excluded,
    subject_share: subjectShare,
    sizes,
    chosen: {
      side: pick.reading.side,
      grid,
      merges: pick.merged.merges,
      agreement: agreement(labels, subject.box, grid, pick.merged.recolor),
    },
    checks,
    problems: failedChecks(checks),
  };
}

/**
 * 挑选（B2-0005 §1 第 4 步）：准入通过的候选里，珠子数离行区间中心最近的一张；同距取序号小的。都不通过时为 null。
 */
export function chooseCandidate(assessments: readonly Assessment[], row: CurveRowSpec): number | null {
  const beadSpan = rowBeads(row);
  const twiceCenter = beadSpan.min + beadSpan.max;
  let best: { index: number; distance: number } | null = null;
  assessments.forEach((a, index) => {
    if (a.problems.length > 0 || a.chosen === null) return;
    const beads = a.chosen.grid.rows.join("").replaceAll(".", "").length;
    const distance = Math.abs(2 * beads - twiceCenter);
    if (best === null || distance < best.distance) best = { index, distance };
  });
  return best === null ? null : (best as { index: number }).index;
}

/** 生图提示词（B2-0005 §2）：主体居中、四周留边、品红纯色背景；颜色上限取目标行的颜色上限。 */
export function artPrompt(subjectEn: string, styleHint: string | undefined, row: CurveRowSpec): string {
  const subject = styleHint === undefined ? subjectEn : `${subjectEn}, ${styleHint}`;
  return [
    `${subject}. Flat 2D icon illustration of a single subject, centered, with a clear empty margin on all sides,`,
    "on a plain solid magenta (#FF00FF) background: one flat color, no gradient, no shadow, no ground, no frame.",
    `Bold flat color areas, at most ${row.colors.max} distinct colors, simple thick shapes, no text, no pattern, no texture.`,
  ].join("\n");
}
