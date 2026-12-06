// 画作管线（B2-0005 §4）：一张原图 → 取景（留空：透明背景，去背景、前景包围盒扩到预设宽高比；铺满：不透明整张插画，
// 不去背景、整图居中裁成宽高比，带透明像素即拒收，R63）→ 多切法切格（3 × 3 种亚格平移，取像素一致率最高的一种）→
// 颜色数超过上限时按「色差 × 边界惩罚」合并到上限（`mergeToN`）→ 加工（R64、R65：每条链路 = 加工工艺 × 变体，工艺的固定段
// 之后按画面读数回环，出一个最终候选）→ 每个最终候选各自准入、量画面。纯函数：同样的字节、预设与加工设置得到同样的
// 评估（可 JSON 序列化，作编排步骤的检查点）。挑选（`chooseCandidate`）在全部原图的全部最终候选上按画面规格排（R62）。
import { decodePng, PngError, type RgbaImage } from "@erp4/sdk/png";
import { PALETTE } from "../../shared/palette.ts";
import { accentColors, admissionChecks, type Check } from "./admission.ts";
import {
  agreement,
  agreementTable,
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
  tableAgreement,
  transparentPixels,
  voteGrid,
} from "./image.ts";
import { type MergeStep, mergeToN } from "./merge.ts";
import { type Choice, FINAL_PICK } from "./picks.ts";
import type { PictureAssessment, PictureValues } from "./picture/index.ts";
import {
  type LoopRound,
  type LoopStop,
  makeJudge,
  PROCESS_CRAFTS,
  type ProcessStep,
  variantSeed,
} from "./process/index.ts";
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

/**
 * 加工设置（R64、R65）：跑哪些加工工艺、有随机工序的工艺各出几个变体、回环至多几步、每步入围与保留几个、种子与这是
 * 第几张原图（推种子用）。
 */
export interface ProcessSettings {
  readonly crafts: readonly string[];
  readonly variants: number;
  readonly loop_steps: number;
  readonly loop_candidates: number;
  readonly loop_keep: number;
  readonly seed: number;
  readonly image: number;
}

/** 容差保真分的色差容差（R64、R65）：加工换成的相近色在它以内不算失真；取工序「相近色」色差的上沿。 */
export const FIDELITY_TOLERANCE = 25;
/**
 * 一条链路交出的一个候选：加工工艺、变体、链路内名次、每步记录（固定段步 + 回环步）、网格、改动比例、保真分、准入与画面损失。
 */
export interface ProcessedCandidate {
  readonly craft: string;
  readonly craft_version: number;
  /** 第几个变体（从 1 起）；确定的工艺只有 1。 */
  readonly variant: number;
  /** 链路内挑选的名次（从 1 起，至多 `loop_keep`）。 */
  readonly rank: number;
  /** 变体种子（十进制）；确定的工艺为 null。 */
  readonly seed: string | null;
  readonly steps: readonly ProcessStep[];
  /** 回环停下的原因。 */
  readonly stop: LoopStop;
  readonly grid: Grid;
  /** 改动的格数与占全部珠子的比例（对照加工前的合并网格）。 */
  readonly changed: number;
  readonly changed_share: number;
  /**
   * 保真分：不加工即合并后的像素一致率；加工后 = 它 − 加工让容差一致率下降的量（相近色不算失真，大幅换色才扣分）。
   */
  readonly fidelity: number;
  /** 与本图前面某个候选网格相同时为那个候选的名（如「补线」），挑选时跳过。 */
  readonly duplicate_of: string | null;
  readonly accents: readonly { readonly key: string; readonly beads: number }[];
  readonly checks: readonly Check[];
  readonly problems: readonly string[];
  /** 画面损失（两位小数）、是否命中画面规格、进损失的读数与只记录的读数。 */
  readonly loss: number;
  readonly hit: boolean;
  readonly values: PictureValues;
  readonly recorded: PictureAssessment["recorded"];
}

/** 链路的名字：「补线 → 拆块 #2」。 */
export const chainName = (c: Pick<ProcessedCandidate, "craft" | "variant" | "seed">): string =>
  `${PROCESS_CRAFTS.get(c.craft).title}${c.seed === null ? "" : ` #${c.variant}`}`;

/** 候选的名字：链路名，链路交出多个时带名次——「补线 → 拆块 #2 · 第 2 名」。 */
export const processedName = (c: Pick<ProcessedCandidate, "craft" | "variant" | "seed" | "rank">): string =>
  `${chainName(c)}${c.rank === 1 ? "" : ` · 第 ${c.rank} 名`}`;

export interface ChainRecord {
  readonly craft: string;
  readonly craft_version: number;
  readonly variant: number;
  readonly seed: string | null;
  readonly stop: LoopStop;
  /** 固定段之后、回环之前的损失；固定段不准入时也照量。 */
  readonly start_loss: number;
  readonly rounds: readonly LoopRound[];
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
  /** 合并网格（不加工）的准入逐条；没有切出网格时为空。 */
  readonly checks: readonly Check[];
  /** 取景、切格这一级的问题（读不了图、背景不纯、主体太小、带透明像素）；空表示切出了网格，准入看各候选。 */
  readonly problems: readonly string[];
  /** 加工候选（R64），按工艺次序、变体次序、链路内名次；没切出网格时为空。 */
  readonly processed: readonly ProcessedCandidate[];
  /** 每条链路的回环记录，按工艺次序、变体次序；没切出网格时为空。 */
  readonly chains: readonly ChainRecord[];
}

const keyOf = (i: number) => (PALETTE[i] as (typeof PALETTE)[number]).key;
const percent = (v: number) => `${Math.round(v * 1000) / 10}%`;
const IDENTITY = PALETTE.map((_, i) => i);

/** 评估一张原图（PNG 字节）对所选预设。 */
export function assessImage(
  bytes: Uint8Array,
  size: ArtSize,
  process: ProcessSettings,
  trace?: ProcessTrace,
): Assessment {
  let image: RgbaImage;
  try {
    image = decodePng(bytes);
  } catch (error) {
    if (error instanceof PngError) return rejected(size, {}, `图片无法读取（${error.code}）：${error.message}`);
    throw error;
  }
  return assessPixels(image, size, process, trace);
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
    processed: [],
    chains: [],
  };
}

/** 同 `assessImage`，输入已解码的像素。 */
export function assessPixels(
  image: RgbaImage,
  size: ArtSize,
  process: ProcessSettings,
  trace?: ProcessTrace,
): Assessment {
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
  const table = agreementTable(labels, pick.shifted, size.width, size.height, merged.recolor);
  const fidelity = tableAgreement(table, merged.grid);
  const checks = admissionChecks(merged.grid, size);
  // 5 加工：每条链路（加工工艺 × 变体）固定段 + 回环段，出一个最终候选，各自准入、量画面（R64、R65）。
  const tolerant = (grid: Grid) => tableAgreement(table, grid, FIDELITY_TOLERANCE);
  const { processed, chains } = processCandidates(merged.grid, size, process, fidelity, tolerant, trace);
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
    problems: [],
    processed,
    chains,
  };
}

/** 加工的观察点（可选，不进检查点）：每条链路的每一步网格，凭它重画中间图。 */
export type ProcessTrace = (event: {
  readonly craft: string;
  readonly variant: number;
  readonly step: ProcessStep | null;
  readonly grid: Grid;
}) => void;

/**
 * 加工并评估全部链路（R65）：每条链路 = 点名的加工工艺 × 变体，工艺交出最后保留的状态与回环记录（`process/`）。骨架造
 * 本图的评估函数（全部链路共用缓存）、推出链路种子、按名调用工艺，再把交出的状态整理成候选：同一张图里网格相同的候选
 * 只量一次，后出现的记 `duplicate_of`。
 */
function processCandidates(
  base: Grid,
  size: ArtSize,
  process: ProcessSettings,
  fidelity: number,
  tolerant: (grid: Grid) => number,
  trace?: ProcessTrace,
): { processed: ProcessedCandidate[]; chains: ChainRecord[] } {
  const beads = base.rows.join("").replaceAll(".", "").length;
  const judge = makeJudge(base, size, fidelity, tolerant);
  const keyOfGrid = (grid: Grid) => grid.rows.join("/");
  const loop = { steps: process.loop_steps, candidates: process.loop_candidates, keep: process.loop_keep };

  const seen = new Map<string, ProcessedCandidate>();
  const out: ProcessedCandidate[] = [];
  const chains: ChainRecord[] = [];
  for (const key of process.crafts) {
    const craft = PROCESS_CRAFTS.get(key);
    const variable = craft.meta.variable;
    for (let variant = 1; variant <= (variable ? process.variants : 1); variant++) {
      const seed = variantSeed(process.seed, process.image, key, variant);
      trace?.({ craft: key, variant, step: null, grid: base });
      const result = craft(
        { grid: base, size, seed: seed.toString(), loop },
        {
          judge,
          ...(trace === undefined ? {} : { trace: (step, grid) => trace({ craft: key, variant, step, grid }) }),
        },
      );
      const chain = { craft: key, craft_version: craft.version, variant, seed: variable ? seed.toString() : null };
      chains.push({ ...chain, stop: result.stop, start_loss: result.start_loss, rounds: result.rounds });
      result.states.forEach(({ grid, steps }, r) => {
        const current = judge(grid);
        const identity = {
          ...chain,
          rank: r + 1,
          steps,
          stop: result.stop,
          grid: current.grid,
          changed: current.changed,
          changed_share: beads === 0 ? 0 : current.changed / beads,
        };
        const gridKey = keyOfGrid(current.grid);
        const twin = seen.get(gridKey);
        if (twin !== undefined) {
          out.push({ ...twin, ...identity, duplicate_of: processedName(twin) });
          return;
        }
        const candidate: ProcessedCandidate = {
          ...identity,
          fidelity: current.fidelity,
          duplicate_of: null,
          accents: accentColors(current.grid, size),
          checks: current.checks,
          problems: current.problems,
          loss: current.picture.loss,
          hit: current.picture.hit,
          values: current.picture.values,
          recorded: current.picture.recorded,
        };
        seen.set(gridKey, candidate);
        out.push(candidate);
      });
    }
  }
  return { processed: out, chains };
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

export type { Choice } from "./picks.ts";

/**
 * 最终挑选（B2-0005 §3.2，R62 阶段 2、R64）：全部原图的全部链路交出的候选里按最终挑选规则（`FINAL_PICK`）挑一个；
 * 都不通过时为 null。评审读数（如可读性）不参与挑选（§3.12）。
 */
export function chooseCandidate(assessments: readonly Assessment[]): Choice | null {
  return FINAL_PICK.choose(assessments);
}
