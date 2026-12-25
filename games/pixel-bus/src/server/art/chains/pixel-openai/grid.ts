// 按画面网格还原（B2-0017 §2）。普通格距先还原再裁边。原格偏细且目标格内主色稳定时，
// 在目标格上直接计票，保留连续深色线。其他密度不盲目缩小。

import type { RgbaImage } from "@erp4/sdk/png";
import { EMPTY_CELL, PALETTE } from "../../../../shared/core/palette.ts";
import type { ImageKey } from "../../../card/index.ts";
import type { Grid, Labels, Rect } from "../../image.ts";
import { lightness } from "../../regions.ts";
import type { ArtSize } from "../../sizes.ts";
import { OUTLINE_LIGHTNESS } from "../../sprite.ts";
import { RECIPES } from "./direction.ts";
import { cellPeriod, tidy } from "./pixel.ts";
import { cellAgreement, edgeProfiles, fitAxis, type Restored, restoreGrid } from "./restore.ts";

/** 普通裁切的下界，低于它只允许通过主色检验的合读。 */
export const FINE_LIMIT = 0.7;
// 多格合读以格内主色稳定为前提。两格相邻且各有约三分之一深色票时才考虑保留细线。
const DENSE = { minPeriodRatio: 0.42, maxImpurity: 0.18, maxMixed: 0.09, inkShare: 0.34 } as const;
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
export function gridSentence(size: ArtSize, image: ImageKey): string {
  const { cols, rows } = canvasGrid(size);
  const cut =
    rows > size.height
      ? ` A total of ${rows - size.height} rows will be cropped across the top and bottom, so keep everything important inside the middle ${size.height} rows.`
      : cols > size.width
        ? ` A total of ${cols - size.width} columns will be cropped across the left and right, so keep everything important inside the middle ${size.width} columns.`
        : "";
  const recipe = RECIPES[size.key];
  const detail =
    image === "whole" && "poster" in recipe
      ? recipe.poster.render
      : image === "backdrop"
        ? recipe.landscape
        : recipe.foreground;
  return `Final artwork grid: ${size.width} columns by ${size.height} rows. Source image canvas: ${size.canvas.replace("x", " by ")} image pixels. The whole source picture uses a logical grid of ${cols} columns by ${rows} rows: every pixel is a large, crisp, equal-sized square block on one grid, upscaled with nearest-neighbor.${cut} ${detail}`;
}

export type OnGrid =
  | {
      readonly ok: true;
      /** 预设尺寸的网格，已合并到颜色上限。 */
      readonly grid: Grid;
      readonly fidelity: number;
      /** 模型画的方块（像素）与网格要求的格（像素）。 */
      readonly period: number;
      readonly dense: boolean;
      readonly subjectFit: boolean;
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

/** 密集原画的一格墨线在目标格里不足一格宽。仅在有相邻墨线支持时保留本格实测深色。
 * 不填没有深色的断口，也不在天空里撒孤点。透明格归属不变，保真仍按未经加权的原始票数计。 */
function preserveInk({ grid, hist }: Restored): Grid {
  const dark = PALETTE.flatMap(({ key }, i) => (lightness(key) < OUTLINE_LIGHTNESS ? [i] : []));
  const { width, height } = grid;
  const votes = new Float64Array(width * height);
  const ink: string[] = [];
  for (let i = 0; i < votes.length; i++) {
    const base = i * (PALETTE.length + 1);
    let total = 0,
      count = 0,
      max = 0;
    for (let j = 0; j <= PALETTE.length; j++) total += hist[base + j] as number;
    for (const j of dark) {
      const n = hist[base + j] as number;
      count += n;
      if (n > max) {
        max = n;
        ink[i] = (PALETTE[j] as (typeof PALETTE)[number]).key;
      }
    }
    votes[i] = count / total;
  }
  const strong = (x: number, y: number) =>
    x >= 0 && x < width && y >= 0 && y < height && (votes[y * width + x] as number) >= DENSE.inkShare;
  return {
    ...grid,
    rows: grid.rows.map((row, y) =>
      [...row]
        .map((c, x) => {
          if (c === EMPTY_CELL || lightness(c) < OUTLINE_LIGHTNESS || !strong(x, y)) return c;
          if (!strong(x - 1, y) && !strong(x + 1, y) && !strong(x, y - 1) && !strong(x, y + 1)) return c;
          return ink[y * width + x] as string;
        })
        .join(""),
    ),
  };
}

/** 把裁成预设宽高比的取景框 `frame` 还原成预设尺寸的网格；格距在内容框 `content` 里量。 */
export function restoreOnGrid(
  image: RgbaImage,
  labels: Labels,
  frame: Rect,
  content: Rect,
  size: ArtSize,
  colors: number,
  kind: ImageKey,
): OnGrid {
  const coarseLimit = kind === "backdrop" ? BACKDROP_COARSE_LIMIT : COARSE_LIMIT;
  const isolatedSubject = kind === "whole" && size.composition === "SUBJECT";
  const edges = edgeProfiles(image, content);
  const period = cellPeriod(edges.x, edges.y);
  if (period === null) return { ok: false, problem: "量不出格距：原图不像像素画" };
  const expected = frame.w / size.width;
  // 模型方块并非恰好半格。只在还能分辨网格且实测主色稳定时合读，避免直接裁掉两侧主体。
  const fine = period < expected * FINE_LIMIT;
  if (period < expected * DENSE.minPeriodRatio)
    return {
      ok: false,
      problem: `模型画得太细：每格 ${px(period)} 像素，网格要求 ${px(expected)}，要裁掉 ${Math.round((1 - period / expected) * 100)}% 以上`,
    };
  if (period > expected * coarseLimit)
    return { ok: false, problem: `模型画得太粗：每格 ${px(period)} 像素，网格要求 ${px(expected)}` };
  // 仅整图中的细格独立主体可以利用透明边距。正确原格、分层位置和细长物体均保持不动。
  const fit =
    isolatedSubject &&
    fine &&
    Math.abs((content.w * size.height) / (content.h * size.width) - 1) <= 0.1 &&
    content.w >= size.width &&
    content.h >= size.height;
  const frameEdges = content === frame ? edges : edgeProfiles(image, frame);
  const nativeCols = fine ? size.width : Math.max(size.width, drawnCount(frameEdges.x, period));
  const nativeRows = fine ? size.height : Math.max(size.height, drawnCount(frameEdges.y, period));
  // 原格裁切会损失超过 15% 画面时，先检查目标格能否保留全景。混色过高时普通格距仍按原格取色。
  const retained = (size.width * size.height) / (nativeCols * nativeRows);
  const stable = (r: Restored) => r.impurity <= DENSE.maxImpurity && r.mixed_share <= DENSE.maxMixed;
  // 先保留原有透明边。只有边距使目标格对不齐，才评估按完整主体对齐的候选。
  const canvas = fine || retained < 0.85 ? restoreGrid(image, labels, frame, size.width, size.height) : null;
  const projected =
    fit && canvas && !stable(canvas) ? restoreGrid(image, labels, content, size.width, size.height, 0.35) : canvas;
  const dense = projected !== null && stable(projected);
  if (projected && fine && !dense) {
    const restored = projected;
    return {
      ok: false,
      problem: `模型画得太细，合读网格杂色率 ${(restored.impurity * 100).toFixed(1)}%，无主色格 ${(restored.mixed_share * 100).toFixed(1)}%`,
    };
  }
  const cols = dense ? size.width : nativeCols;
  const rows = dense ? size.height : nativeRows;
  const restored = dense ? projected : restoreGrid(image, labels, frame, cols, rows);
  const [left, top] = [Math.floor((cols - size.width) / 2), Math.floor((rows - size.height) / 2)];
  const cropped: Grid = {
    width: size.width,
    height: size.height,
    rows: restored.grid.rows.slice(top, top + size.height).map((r) => r.slice(left, left + size.width)),
  };
  // 竖版整图合读时也会丢失窄描边。仅在目标格上保留相邻墨线，原格裁切和分层不改。
  const keepInk = fine || (dense && kind === "whole" && RECIPES[size.key].keepSceneInk);
  const tidied = tidy(keepInk ? preserveInk(restored) : cropped, colors);
  return {
    ok: true,
    grid: tidied.grid,
    fidelity: Math.round(cellAgreement(restored, tidied.grid, tidied.recolor, -left, -top) * 1000) / 1000,
    period,
    dense,
    subjectFit: projected !== canvas,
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
    kept: pct((r.grid.width * r.grid.height) / (r.cols * r.rows)),
    cells: r.subjectFit
      ? "主体对齐合读"
      : r.dense
        ? "多格合读"
        : r.cols === r.grid.width && r.rows === r.grid.height
          ? `${r.cols}×${r.rows}`
          : `${r.cols}×${r.rows}，居中裁`,
    impurity: pct(r.restored.impurity),
    merged: r.merged,
  };
}

/** 与 `gridNotes` 对应的报告列。 */
export const GRID_NOTE_COLUMNS = [
  { key: "period", label: "方块 / 网格（像素）" },
  { key: "cells", label: "还原格数" },
  { key: "kept", label: "取景框保留面积" },
  { key: "impurity", label: "格内杂色率" },
  { key: "merged", label: "合并色数" },
] as const;

/** 还原这一步的一句话：模型画的格数、是否居中裁到预设、合并了几色。 */
export function restoredDetail(
  r: { readonly cols: number; readonly rows: number; readonly merged: number; readonly dense: boolean },
  size: { readonly width: number; readonly height: number },
): string {
  const drawn = r.dense
    ? `多格合读到 ${size.width}×${size.height} 格`
    : r.cols === size.width && r.rows === size.height
      ? `还原 ${size.width}×${size.height} 格`
      : `模型画了 ${r.cols}×${r.rows} 格，居中裁到 ${size.width}×${size.height}`;
  return `${drawn}，合并 ${r.merged} 色`;
}
