// 画作管线（B2-0005 §4）：一张原图 → 取景（留空：透明背景，去背景、前景包围盒扩到预设宽高比；铺满：不透明整张插画，
// 不去背景、整图居中裁成宽高比，带透明像素即拒收，R63）→ 多切法切格（3 × 3 种亚格平移，取像素一致率最高的一种）→
// 颜色数超过上限时按「色差 × 边界惩罚」合并到上限（`mergeToN`）→ 加工（R64、R65：每条链路 = 方案 × 变体，方案的固定段
// 之后按画面读数回环，出一个最终候选）→ 每个最终候选各自准入、量画面。纯函数：同样的字节、预设与加工设置得到同样的
// 评估（可 JSON 序列化，作编排步骤的检查点）。挑选（`chooseCandidate`）在全部原图的全部最终候选上按画面规格排（R62）。
import { decodePng, PngError, type RgbaImage } from "@erp4/sdk/png";
import { staticPeel } from "../../shared/features/index.ts";
import { PALETTE } from "../../shared/palette.ts";
import { SplitMix64 } from "../../shared/random.ts";
import { Geometry } from "../../shared/rules/board.ts";
import { accentColors, admissionChecks, type Check, failedChecks } from "./admission.ts";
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
import { assessPicture, CHOICE_KEYS, type PictureAssessment, type PictureValues } from "./picture/index.ts";
import {
  LOOP_MIN_DELTA,
  LOOP_SCREEN,
  LOOP_STRATEGIES,
  LOOP_TRIES,
  loopSeed,
  PROCESS_PLANS,
  type ProcessFocus,
  type ProcessStep,
  planVariable,
  runPlan,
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

/** 加工设置（R64、R65）：跑哪些方案、有随机性的方案各出几个变体、回环至多几步、种子与这是第几张原图（推种子用）。 */
export interface ProcessSettings {
  readonly plans: readonly string[];
  readonly variants: number;
  readonly loop_steps: number;
  readonly seed: number;
  readonly image: number;
}

/** 容差保真分的色差容差（R64、R65）：加工换成的相近色在它以内不算失真；取加工策略「相近色」色差的上沿。 */
export const FIDELITY_TOLERANCE = 25;
/** 加工改动格占全部珠子的上限（R64）：超过的候选不准入。 */
export const CHANGED_SHARE_MAX = 0.35;

/**
 * 回环的落点（R65）：分段可选色里越界最多的一段（都在区间内时为 null）；这一段对应的格按静态剥层的进度分（层号从浅到
 * 深累计珠数，落在该段占比里的层），与画面层模拟的分段同口径。铺满的画每层就是一行，开局一段是底下几行。
 */
export function loopFocus(grid: Grid, picture: PictureAssessment): ProcessFocus | null {
  let band = -1;
  let worst = 0;
  CHOICE_KEYS.forEach((key, b) => {
    const gap = picture.gaps[key] ?? 0;
    if (gap > worst) [band, worst] = [b, gap];
  });
  if (band < 0) return null;
  const peel = staticPeel(new Geometry(grid.width, grid.height, grid.rows));
  const total = peel.perLayer.reduce((sum, layer) => sum + layer.reduce((a, n) => a + n, 0), 0);
  const bandOfLayer: number[] = [];
  let before = 0;
  for (const layer of peel.perLayer) {
    bandOfLayer.push(Math.min(CHOICE_KEYS.length - 1, Math.floor((before / total) * CHOICE_KEYS.length)));
    before += layer.reduce((a, n) => a + n, 0);
  }
  const cells = new Uint8Array(grid.width * grid.height);
  peel.cellLayer.forEach((layer, p) => {
    if (layer >= 0 && bandOfLayer[layer] === band) cells[p] = 1;
  });
  return { band, cells };
}

/** 回环为什么停（R65）：命中、无进步、步数到上限、回环关闭（`loop_steps` = 0）、固定段的结果不准入（不回环）。 */
export type LoopStop = "HIT" | "NO_GAIN" | "MAX_STEPS" | "OFF" | "NOT_ADMITTED";

/** 一条链路的最终候选：方案、变体、每步记录（方案步 + 回环步）、网格、改动比例、保真分、准入与画面损失。 */
export interface ProcessedCandidate {
  readonly plan: string;
  readonly plan_version: number;
  /** 第几个变体（从 1 起）；确定的方案只有 1。 */
  readonly variant: number;
  /** 变体种子（十进制）；确定的方案为 null。 */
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

/** 候选的名字：「补线 → 拆块 #2」。 */
export const processedName = (c: Pick<ProcessedCandidate, "plan" | "variant" | "seed">): string =>
  `${PROCESS_PLANS.get(c.plan).title}${c.seed === null ? "" : ` #${c.variant}`}`;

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
  /** 加工候选（R64），按方案次序、变体次序；没切出网格时为空。 */
  readonly processed: readonly ProcessedCandidate[];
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
  // 5 加工：每条链路（方案 × 变体）固定段 + 回环段，出一个最终候选，各自准入、量画面（R64、R65）。
  const tolerant = (grid: Grid) => tableAgreement(table, grid, FIDELITY_TOLERANCE);
  const processed = processCandidates(merged.grid, size, process, fidelity, tolerant, trace);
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
  };
}

/** 一张网格的评估：保真分、准入、画面（回环每一步与最终候选都用它）。 */
interface Judged {
  readonly grid: Grid;
  readonly changed: number;
  readonly fidelity: number;
  readonly checks: readonly Check[];
  readonly problems: string[];
  readonly picture: PictureAssessment;
}

/** 回环与审阅页的观察点（可选，不进检查点）：每条链路的每一步网格，凭它重画中间图。 */
export type ProcessTrace = (event: {
  readonly plan: string;
  readonly variant: number;
  readonly step: ProcessStep | null;
  readonly grid: Grid;
}) => void;

/**
 * 加工并评估全部链路（R65）：每条链路 = 方案的固定段 → 回环段（量画面 → 回环策略各试一遍 → 过护栏、取损失最小的一步 →
 * 损失下降不到 `LOOP_MIN_DELTA` 即撤回并停；命中或步数到上限也停）。同一张图里最终网格相同的链路只量一次，后出现的记
 * `duplicate_of`。
 */
function processCandidates(
  base: Grid,
  size: ArtSize,
  process: ProcessSettings,
  fidelity: number,
  tolerant: (grid: Grid) => number,
  trace?: ProcessTrace,
): ProcessedCandidate[] {
  const beads = base.rows.join("").replaceAll(".", "").length;
  const baseTolerant = tolerant(base);
  const changedOf = (grid: Grid) => {
    let changed = 0;
    for (let y = 0; y < base.height; y++)
      for (let x = 0; x < base.width; x++)
        if ((base.rows[y] as string)[x] !== (grid.rows[y] as string)[x]) changed += 1;
    return changed;
  };
  // 同一张图的不同链路、不同尝试常落到同一张网格上（如补线后再回环），按网格缓存评估。
  const judged = new Map<string, Judged>();
  /** 评估一张网格；`games` 给了就是回环粗筛的少局数读数（不进最终候选）。 */
  const judge = (grid: Grid, games?: number): Judged => {
    const key = `${games ?? "full"}|${grid.rows.join("/")}`;
    const hit = judged.get(key);
    if (hit !== undefined) return hit;
    const result = judgeOnce(grid, games);
    judged.set(key, result);
    return result;
  };
  const judgeOnce = (grid: Grid, games?: number): Judged => {
    const changed = changedOf(grid);
    const f = changed === 0 ? fidelity : Math.min(1, Math.max(0, fidelity - (baseTolerant - tolerant(grid))));
    const checks = admissionChecks(grid, size);
    const problems = failedChecks(checks);
    const share = beads === 0 ? 0 : changed / beads;
    if (share > CHANGED_SHARE_MAX)
      problems.push(`加工改动过多：改了 ${percent(share)} 的格子，上限 ${percent(CHANGED_SHARE_MAX)}`);
    return { grid, changed, fidelity: f, checks, problems, picture: assessPicture(grid, size, f, undefined, games) };
  };
  /** 护栏（R65）：准入；保真分不降到下沿以下（已在下沿以下不再降）；孤点率不超上沿（已超不再升）。 */
  const guarded = (from: Judged, to: Judged): boolean => {
    if (to.problems.length > 0) return false;
    const floor = from.picture.resolved.intervals.fidelity?.[0] ?? 0;
    if (to.fidelity < Math.min(floor, from.fidelity)) return false;
    const ceiling = from.picture.resolved.intervals.noise?.[1] ?? 1;
    return to.picture.values.noise <= Math.max(ceiling, from.picture.values.noise);
  };

  const seen = new Map<string, ProcessedCandidate>();
  const out: ProcessedCandidate[] = [];
  for (const plan of process.plans) {
    const variable = planVariable(plan);
    for (let variant = 1; variant <= (variable ? process.variants : 1); variant++) {
      const seed = variantSeed(process.seed, process.image, plan, variant);
      trace?.({ plan, variant, step: null, grid: base });
      const fixed = runPlan(plan, base, size, seed, (step, grid) => trace?.({ plan, variant, step, grid }));
      const steps: ProcessStep[] = [...fixed.steps];
      let current = judge(fixed.grid);
      let stop: LoopStop =
        process.loop_steps === 0 ? "OFF" : current.problems.length > 0 ? "NOT_ADMITTED" : "MAX_STEPS";
      for (let n = 1; stop === "MAX_STEPS" && n <= process.loop_steps; n++) {
        if (current.picture.hit) {
          stop = "HIT";
          break;
        }
        const focus = loopFocus(current.grid, current.picture);
        const tries = LOOP_STRATEGIES.flatMap((strategy) =>
          focus !== null && strategy.focusable
            ? [
                { strategy, focus: null },
                { strategy, focus },
              ]
            : [{ strategy, focus: null }],
        );
        // 粗筛：每个尝试先用少局数的读数排（护栏与孤点率、保真分都与局数无关），入围的再按默认局数量、取最好的一步。
        const screened: { quick: Judged; step: ProcessStep; grid: Grid }[] = [];
        for (const { strategy, focus: at } of tries) {
          for (let attempt = 1; attempt <= (strategy.variable ? LOOP_TRIES : 1); attempt++) {
            const stepSeed = loopSeed(seed, n, at === null ? strategy.key : `${strategy.key}@${at.band}`, attempt);
            const outcome = strategy.apply(current.grid, size, new SplitMix64(stepSeed), at ?? undefined);
            if (outcome.changed === 0) continue;
            if (at !== null && outsideFocus(current.grid, outcome.grid, at))
              throw new Error(`process strategy ${strategy.key} changed cells outside its focus`);
            const quick = judge(outcome.grid, LOOP_SCREEN.games);
            if (!guarded(current, quick)) continue;
            screened.push({
              quick,
              grid: outcome.grid,
              step: {
                key: strategy.key,
                version: strategy.version,
                changed: outcome.changed,
                note: at === null ? outcome.note : `第 ${at.band + 1} 段：${outcome.note}`,
                source: "LOOP",
                seed: strategy.variable ? stepSeed.toString() : null,
                loss: null,
              },
            });
          }
        }
        screened.sort((a, b) => a.quick.picture.raw_loss - b.quick.picture.raw_loss || a.step.changed - b.step.changed);
        let best: { judged: Judged; step: ProcessStep } | null = null;
        for (const { grid, step } of screened.slice(0, LOOP_SCREEN.keep)) {
          const full = judge(grid);
          const better =
            best === null ||
            full.picture.raw_loss < best.judged.picture.raw_loss ||
            (full.picture.raw_loss === best.judged.picture.raw_loss && step.changed < best.step.changed);
          if (better) best = { judged: full, step: { ...step, loss: full.picture.loss } };
        }
        if (best === null || best.judged.picture.raw_loss > current.picture.raw_loss - LOOP_MIN_DELTA) {
          stop = "NO_GAIN";
          break;
        }
        steps.push(best.step);
        current = best.judged;
        trace?.({ plan, variant, step: best.step, grid: current.grid });
      }
      if (stop === "MAX_STEPS" && current.picture.hit) stop = "HIT";

      const identity = {
        plan,
        plan_version: PROCESS_PLANS.get(plan).version,
        variant,
        seed: variable ? seed.toString() : null,
        steps,
        stop,
        grid: current.grid,
        changed: current.changed,
        changed_share: beads === 0 ? 0 : current.changed / beads,
      };
      const key = current.grid.rows.join("/");
      const twin = seen.get(key);
      if (twin !== undefined) {
        out.push({ ...twin, ...identity, duplicate_of: processedName(twin) });
        continue;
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
      seen.set(key, candidate);
      out.push(candidate);
    }
  }
  return out;
}

/** 加工改到了落点外的格。 */
function outsideFocus(before: Grid, after: Grid, focus: ProcessFocus): boolean {
  for (let y = 0; y < before.height; y++)
    for (let x = 0; x < before.width; x++)
      if ((before.rows[y] as string)[x] !== (after.rows[y] as string)[x] && focus.cells[y * before.width + x] !== 1)
        return true;
  return false;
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

/** 选中的候选：第几张原图、它的第几个加工候选。 */
export interface Choice {
  readonly image: number;
  readonly candidate: number;
}

/**
 * 挑选（B2-0005 §3.2，R62 阶段 2、R64）：全部原图的全部加工候选里，准入通过、不是重复的，按画面规格排——损失小 →
 * 保真分高 → 原图序号小 → 候选序号小；都不通过时为 null。评审读数（如可读性）不参与挑选（§3.12）。
 */
export function chooseCandidate(assessments: readonly Assessment[]): Choice | null {
  let best: (Choice & { loss: number; fidelity: number }) | null = null;
  assessments.forEach((a, image) => {
    a.processed.forEach((c, candidate) => {
      if (c.problems.length > 0 || c.duplicate_of !== null) return;
      if (best === null || c.loss < best.loss || (c.loss === best.loss && c.fidelity > best.fidelity))
        best = { image, candidate, loss: c.loss, fidelity: c.fidelity };
    });
  });
  if (best === null) return null;
  const { image, candidate } = best as Choice;
  return { image, candidate };
}
