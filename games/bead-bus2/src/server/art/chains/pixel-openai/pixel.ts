// 两条 OpenAI 像素画链路共用的像素步骤：整图映射到调色板（铺满不去背景；单主体按透明或纯色底去背景，沿用管线的
// 背景判定）、还原后的收尾（合并到颜色上限）、模型实际画了多少格的诊断。
import type { RgbaImage } from "@erp4/sdk/png";
import {
  detectBackground,
  EDGE_PURITY_MIN,
  excludedColors,
  type Grid,
  type Labels,
  labelImage,
  type Rect,
  SUBJECT_SHARE_MIN,
  subjectBox,
} from "../../image.ts";
import { mergeToN } from "../../merge.ts";

const pct = (v: number) => `${Math.round(v * 1000) / 10}%`;

/** 铺满：每像素映射到最近的调色板色，只有透明像素是背景。 */
export const sceneLabels = (image: RgbaImage): Labels => labelImage(image, null, []);

/** 单主体的去背景结果：每像素的类、主体包围盒与主体占比；或做不了的原因（中文）。 */
export type SpriteLabels =
  | {
      readonly ok: true;
      readonly labels: Labels;
      readonly box: Rect;
      readonly share: number;
      readonly background: string;
    }
  | { readonly ok: false; readonly problem: string };

/**
 * 单主体：透明底直接按 alpha；不是透明底时（模型没照做）按四边主导色判纯色底并去掉（同管线的单主体取景），边缘不够
 * 纯即失败。主体占比太小也失败。
 */
export function spriteLabels(image: RgbaImage): SpriteLabels {
  const background = detectBackground(image);
  if (background.kind === "COLOR" && background.purity < EDGE_PURITY_MIN)
    return {
      ok: false,
      problem: `背景既不透明也不是纯色：边缘与主导色同色的比例 ${pct(background.purity)}，至少 ${pct(EDGE_PURITY_MIN)}`,
    };
  const labels =
    background.kind === "TRANSPARENT"
      ? labelImage(image, null, [])
      : labelImage(image, background, excludedColors(background));
  const found = subjectBox(labels);
  const share = found === null ? 0 : found.pixels / (image.width * image.height);
  if (found === null || share < SUBJECT_SHARE_MIN)
    return { ok: false, problem: `主体太小：占画面 ${pct(share)}，至少 ${pct(SUBJECT_SHARE_MIN)}` };
  return {
    ok: true,
    labels,
    box: found.box,
    share,
    background: background.kind === "TRANSPARENT" ? "透明" : `纯色 ${background.hex}`,
  };
}

/** 收尾的结果：网格、调色板序号的合并映射（保真分用）与合并了几种颜色。 */
export interface Tidied {
  readonly grid: Grid;
  readonly recolor: readonly number[];
  readonly merged: number;
}

/** 明度（L*）低于它的颜色算深色描边。 */
export const DARK_LIGHTNESS = 35;

/**
 * 收尾：按「色差 × 边界惩罚」合并到至多 `colors` 色。描边色与相邻色色差大、接触多，代价高，不会先被并掉，所以描边的
 * 闭合由还原本身保证（格界落在边上，1 格宽的线不丢）。不再补断线：对标实测（竞品网格原样过一遍）管线的「补线」即使
 * 只留改成深色的格，也会改掉 4%–5% 的格，在还原准确时只有害处。
 */
export function tidy(grid: Grid, colors: number): Tidied {
  const merged = mergeToN(grid, colors);
  return { grid: merged.grid, recolor: merged.recolor, merged: merged.steps.length };
}

/**
 * 模型实际画了多少格（诊断，进报告）：边能量的自相关在 [3, len/8] 像素的滞后里，取不低于最高峰 80% 的最小滞后作
 * 周期（同 unfake 取「最低的近峰」避开倍频）；len / 周期即格数。边能量太弱（不是像素画）时为 null。
 */
export function drawnCells(edges: Float64Array): number | null {
  const len = edges.length - 1;
  const maxLag = Math.floor(len / 8);
  if (maxLag < 3) return null;
  let energy = 0;
  for (const e of edges) energy += e * e;
  if (energy === 0) return null;
  const corr: number[] = [];
  for (let lag = 3; lag <= maxLag; lag++) {
    let s = 0;
    for (let c = 0; c + lag <= len; c++) s += (edges[c] as number) * (edges[c + lag] as number);
    corr.push(s / energy);
  }
  const top = Math.max(...corr);
  if (top <= 0) return null;
  for (let i = 0; i < corr.length; i++) {
    const v = corr[i] as number;
    // 起点不算峰：模糊让小滞后的自相关单调下降，起点总是最大。
    const isPeak = i > 0 && v >= (corr[i - 1] as number) && v >= (corr[i + 1] ?? Number.NEGATIVE_INFINITY);
    if (isPeak && v >= 0.8 * top) return Math.round((len / (i + 3)) * 10) / 10;
  }
  return null;
}
