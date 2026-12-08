// 背景件（B2-0017 §3、§4）：铺满的调色板像素画，格数等于预设尺寸，不画角色；原件同画作（`artworkPng`）。背景评估只看
// 「当衬底合不合格」：硬边占比（太吵会抢主体）、平均区域面积（太平滑会让合成画区域过大）、孤立像素率（杂点）、保真分。
// 区间是带版本的可调常量（`BACKDROP_MODEL`），改区间即版本 +1；测试不锁区间值。
import type { AttributeValues } from "@erp4/sdk";
import { pictureReadings } from "../../shared/features/index.ts";
import { EMPTY_CELL } from "../../shared/palette.ts";
import { gridStats } from "./admission.ts";
import { readArtworkPng } from "./artwork-file.ts";
import type { Grid } from "./image.ts";
import { ART_SIZES, type ArtSize } from "./sizes.ts";
import { styleOf } from "./style.ts";
import { textureOf } from "./texture.ts";

export const BACKDROP_KEYS = ["hard_edges", "mean_region", "noise", "fidelity"] as const;
export type BackdropKey = (typeof BACKDROP_KEYS)[number];

/**
 * 背景评估 `b1` 版本 1（2026-12-08）：初值按已买背景量得。多色相低反差背景硬边 0.02–0.29、平均区域 13–25 珠；粗花纹背景
 * 硬边 0.27–0.85；过平滑背景平均区域 29–71 珠，合成后 p3 多半不中。
 */
export const BACKDROP_MODEL = Object.freeze({
  key: "b1",
  version: 1,
  intervals: Object.freeze<Record<BackdropKey, readonly [number, number]>>({
    hard_edges: [0, 0.35],
    mean_region: [0, 26],
    noise: [0, 0.08],
    fidelity: [0.8, 1],
  }),
  scale: Object.freeze<Record<BackdropKey, number>>({
    hard_edges: 0.03,
    mean_region: 2.5,
    noise: 0.019,
    fidelity: 0.05,
  }),
});

/** 由网格量得的背景读数（保真分另给）。 */
export function backdropReadings(grid: Grid, size: ArtSize) {
  return {
    hard_edges: styleOf(grid).hardEdges,
    mean_region: textureOf(grid).meanRegion,
    noise: pictureReadings(grid, size.smax).noise,
  };
}

export interface BackdropAssessment {
  readonly values: Readonly<Record<BackdropKey, number>>;
  readonly gaps: Readonly<Record<BackdropKey, number>>;
  readonly loss: number;
  readonly hit: boolean;
}

/** 越界量 ÷ 尺度之和；都在区间内即命中。 */
export function assessBackdrop(grid: Grid, size: ArtSize, fidelity: number): BackdropAssessment {
  const values = { ...backdropReadings(grid, size), fidelity: Math.round(fidelity * 1000) / 1000 };
  const gaps = Object.fromEntries(
    BACKDROP_KEYS.map((k) => {
      const [lo, hi] = BACKDROP_MODEL.intervals[k];
      return [k, Math.max(0, lo - values[k], values[k] - hi) / BACKDROP_MODEL.scale[k]];
    }),
  ) as Record<BackdropKey, number>;
  const raw = BACKDROP_KEYS.reduce((s, k) => s + gaps[k], 0);
  return { values, gaps, loss: Math.round(raw * 100) / 100, hit: raw === 0 };
}

/** 背景件的属性：名称（场景）、尺寸、颜色数、读数与判定；链路身份由链路另加。 */
export function backdropAttributes(title: string, size: ArtSize, grid: Grid, fidelity: number): AttributeValues {
  const a = assessBackdrop(grid, size, fidelity);
  return {
    title,
    size: size.key,
    colors: gridStats(grid).colors,
    ...a.values,
    backdrop_model: BACKDROP_MODEL.key,
    backdrop_model_version: BACKDROP_MODEL.version,
    backdrop_hit: a.hit,
    backdrop_loss: a.loss,
  };
}

/** `backdrop.validate_content`：调色板 PNG、尺寸等于属性里的预设、铺满没有空格、量得的读数与属性一致。 */
export function validateBackdropContent(content: Uint8Array, attributes: AttributeValues): readonly string[] {
  const read = readArtworkPng(content);
  if ("problems" in read) return read.problems;
  const size = ART_SIZES.find((s) => s.key === attributes.size);
  if (size === undefined) return [`属性 size 为 ${String(attributes.size)}，不是预设尺寸`];
  const { grid } = read;
  if (grid.width !== size.width || grid.height !== size.height)
    return [`原件 ${grid.width}×${grid.height}，预设 ${size.key} 是 ${size.width}×${size.height}`];
  const empty = grid.rows.join("").split(EMPTY_CELL).length - 1;
  if (empty > 0) return [`背景须铺满，原件有 ${empty} 格空格`];
  const problems: string[] = [];
  for (const [name, value] of Object.entries({ colors: gridStats(grid).colors, ...backdropReadings(grid, size) }))
    if (attributes[name] !== value) problems.push(`属性 ${name} 为 ${String(attributes[name])}，背景实际为 ${value}`);
  return problems;
}
