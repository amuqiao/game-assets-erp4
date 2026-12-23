// 按画面网格还原（B2-0017 §2）：提示词要模型按画布网格画（一格一珠），还原只裁不缩。量模型画的方块大小 p（两轴共用
// 格距），对照网格要求的 p₀ = 取景框宽 ÷ 预设列数：p 不在 [p₀ × FINE_LIMIT, p₀ × COARSE_LIMIT] 或量不出格距的不成候选。
// 每条轴的格数：取景框 ÷ p 附近 ±1 格里格界命中边能量最多的那个（格距估计有百分之一左右的偏差，几十格累积起来就差
// 一格；格数对了，格界才落在方块边上）；不多于预设的按预设格数还原（一格不会吞进两个方块），多于预设的按模型自带的
// 格数还原、再居中裁成预设尺寸。最后合并到颜色上限。
import type { RgbaImage } from "@erp4/sdk/png";
import type { Grid, Labels, Rect } from "../../image.ts";
import type { ArtSize } from "../../sizes.ts";
import { cellPeriod, tidy } from "./pixel.ts";
import { cellAgreement, edgeProfiles, fitAxis, type Restored, restoreGrid } from "./restore.ts";

/** 方块比网格要求细到这个比例以下（要裁掉三成以上）就不成候选。可调。 */
export const FINE_LIMIT = 0.7;
/** 方块比网格要求粗到这个比例以上就不成候选：按非整数倍放大会让 1 格的描边忽粗忽细。可调。 */
export const COARSE_LIMIT = 1.15;
/**
 * 背景的「太粗」上限：背景没有 1 格的描边，非整数倍放大只让色块边缘差一格，不伤画面（对照实测里背景画到要求的
 * 1.2 倍）。可调。
 */
export const BACKDROP_COARSE_LIMIT = 1.5;

/**
 * 画布网格：生图画布的宽高比和预设不一定一样（38×52 用 1024×1536），格大小 p₀ = min(画布宽 ÷ 列数, 画布高 ÷ 行数)，
 * 画布网格 = 画布 ÷ p₀；还原时居中裁成预设，上下（或左右）各裁掉 `top`（`left`）格左右。提示词按它写。
 */
export function canvasGrid(size: ArtSize): { readonly cols: number; readonly rows: number } {
  const [w, h] = size.canvas.split("x").map(Number) as [number, number];
  const p0 = Math.min(w / size.width, h / size.height);
  return { cols: Math.round(w / p0), rows: Math.round(h / p0) };
}

/**
 * 网格句（生图模板的 `{{grid}}`，B2-0005 §1.5）：整张画只有画布网格那么多像素，每个像素是同一网格上一样大的清晰方块，
 * 最近邻放大；画布比预设多出的行（列）会被裁掉，主体放在中间。分支在代码里，不进数据。
 */
export function gridSentence(size: ArtSize): string {
  const { cols, rows } = canvasGrid(size);
  const cut =
    rows > size.height
      ? ` The top and bottom ${Math.ceil((rows - size.height) / 2)} rows will be cut off, so keep everything important inside the middle ${size.height} rows.`
      : cols > size.width
        ? ` The left and right ${Math.ceil((cols - size.width) / 2)} columns will be cut off, so keep everything important inside the middle ${size.width} columns.`
        : "";
  return `The whole picture is only ${cols} pixels wide and ${rows} pixels tall: every pixel is a large, crisp, equal-sized square block on one grid, upscaled with nearest-neighbor.${cut}`;
}

export type OnGrid =
  | {
      readonly ok: true;
      /** 预设尺寸的网格，已合并到颜色上限。 */
      readonly grid: Grid;
      readonly fidelity: number;
      /** 模型画的方块（像素）与网格要求的格（像素）。 */
      readonly period: number;
      readonly expected: number;
      /** 还原用的格数（画细了时比预设多）与居中裁掉的左、上格数。 */
      readonly cols: number;
      readonly rows: number;
      readonly left: number;
      readonly top: number;
      readonly restored: Restored;
      readonly merged: number;
    }
  | { readonly ok: false; readonly problem: string };

const px = (v: number) => (Math.round(v * 10) / 10).toFixed(1);

/** 一条轴上模型画了几格：`len ÷ period` 四舍五入的前后各一格里，格界命中边能量最多的格数（平局取少的）。 */
function drawnCount(edges: Float64Array, period: number): number {
  const len = edges.length - 1;
  const guess = Math.round(len / period);
  let best = { cells: 0, capture: Number.NEGATIVE_INFINITY };
  for (let cells = Math.max(1, guess - 1); cells <= Math.min(len, guess + 1); cells++) {
    const { capture } = fitAxis(edges, cells);
    if (capture > best.capture) best = { cells, capture };
  }
  return best.cells;
}

/** 把裁成预设宽高比的取景框 `frame` 还原成预设尺寸的网格；格距在内容框 `content` 里量。 */
export function restoreOnGrid(
  image: RgbaImage,
  labels: Labels,
  frame: Rect,
  content: Rect,
  size: ArtSize,
  colors: number,
  coarseLimit: number = COARSE_LIMIT,
): OnGrid {
  const edges = edgeProfiles(image, content);
  const period = cellPeriod(edges.x, edges.y);
  if (period === null) return { ok: false, problem: "量不出格距：原图不像像素画" };
  const expected = frame.w / size.width;
  if (period < expected * FINE_LIMIT)
    return {
      ok: false,
      problem: `模型画得太细：每格 ${px(period)} 像素，网格要求 ${px(expected)}，要裁掉 ${Math.round((1 - period / expected) * 100)}% 以上`,
    };
  if (period > expected * coarseLimit)
    return { ok: false, problem: `模型画得太粗：每格 ${px(period)} 像素，网格要求 ${px(expected)}` };
  const frameEdges = edgeProfiles(image, frame);
  const cols = Math.max(size.width, drawnCount(frameEdges.x, period));
  const rows = Math.max(size.height, drawnCount(frameEdges.y, period));
  const restored = restoreGrid(image, labels, frame, cols, rows);
  const [left, top] = [Math.floor((cols - size.width) / 2), Math.floor((rows - size.height) / 2)];
  const cropped: Grid = {
    width: size.width,
    height: size.height,
    rows: restored.grid.rows.slice(top, top + size.height).map((r) => r.slice(left, left + size.width)),
  };
  const tidied = tidy(cropped, colors);
  return {
    ok: true,
    grid: tidied.grid,
    fidelity: Math.round(cellAgreement(restored, tidied.grid, tidied.recolor, -left, -top) * 1000) / 1000,
    period,
    expected,
    cols,
    rows,
    left,
    top,
    restored,
    merged: tidied.merged,
  };
}

/** 报告用：模型画的方块与网格要求、还原格数与裁边。 */
export function gridNotes(r: Extract<OnGrid, { ok: true }>): Readonly<Record<string, string | number>> {
  const pct = (v: number) => `${Math.round(v * 1000) / 10}%`;
  return {
    period: `${px(r.period)} / ${px(r.expected)}`,
    cells: r.cols === r.grid.width && r.rows === r.grid.height ? `${r.cols}×${r.rows}` : `${r.cols}×${r.rows}，居中裁`,
    impurity: pct(r.restored.impurity),
    merged: r.merged,
  };
}

/** 与 `gridNotes` 对应的报告列。 */
export const GRID_NOTE_COLUMNS = [
  { key: "period", label: "方块 / 网格（像素）" },
  { key: "cells", label: "还原格数" },
  { key: "impurity", label: "格内杂色率" },
  { key: "merged", label: "合并色数" },
] as const;

/** 还原这一步的一句话：模型画的格数、是否居中裁到预设、合并了几色。 */
export function restoredDetail(
  r: { readonly cols: number; readonly rows: number; readonly merged: number },
  size: { readonly width: number; readonly height: number },
): string {
  const drawn =
    r.cols === size.width && r.rows === size.height
      ? `还原 ${size.width}×${size.height} 格`
      : `模型画了 ${r.cols}×${r.rows} 格，居中裁到 ${size.width}×${size.height}`;
  return `${drawn}，合并 ${r.merged} 色`;
}
