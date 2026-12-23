// 背景件（B2-0017 §3、§4）：铺满的调色板像素画，格数等于预设尺寸，不画角色；原件同画作（`artworkPng`）。背景评估只看
// 「当衬底合不合格」：硬边占比（太吵会抢主体）、孤立像素率（杂点）、保真分。平均区域面积只记录、不判：背景的大块
// 平色会被角色盖掉一大片，合成后区域多大由画作评估判，背景自己判就用错了尺子。区间是带版本的可调常量
// （`BACKDROP_MODEL`），改区间即版本 +1；测试不锁区间值。
import type { AttributeValues } from "@erp4/sdk";
import { EMPTY_CELL } from "../../shared/core/palette.ts";
import { isolatedShare } from "../../shared/features/index.ts";
import { gridStats } from "./admission.ts";
import { readArtworkPng } from "./artwork-file.ts";
import { type AssetAssessment, type AssetModel, assessByIntervals } from "./asset-model.ts";
import type { Grid } from "./image.ts";
import { ART_SIZES, type ArtSize } from "./sizes.ts";
import { styleOf } from "./style.ts";
import { textureOf } from "./texture.ts";

/** 背景的读数（报告与属性）；判定只看其中的 `BACKDROP_JUDGED`。 */
export const BACKDROP_KEYS = ["hard_edges", "mean_region", "noise", "fidelity"] as const;
export type BackdropKey = (typeof BACKDROP_KEYS)[number];
const BACKDROP_JUDGED = ["hard_edges", "noise", "fidelity"] as const;
type JudgedKey = (typeof BACKDROP_JUDGED)[number];

/**
 * 背景评估 `b1` 版本 2（2026-12-08）：去掉平均区域面积的区间（对照实测 6 张背景里 3 张只因它不合格，看图都是合用的安静
 * 衬底）。其余初值按已买背景量得：多色相低反差背景硬边 0.02–0.29；粗花纹背景硬边 0.27–0.85。
 */
export const BACKDROP_MODEL: AssetModel<JudgedKey> = Object.freeze({
  key: "b1",
  version: 2,
  intervals: Object.freeze<Record<JudgedKey, readonly [number, number]>>({
    hard_edges: [0, 0.35],
    noise: [0, 0.08],
    fidelity: [0.8, 1],
  }),
  scale: Object.freeze<Record<JudgedKey, number>>({
    hard_edges: 0.03,
    noise: 0.019,
    fidelity: 0.05,
  }),
});

/** 由网格量得的背景读数（保真分另给）。 */
export function backdropReadings(grid: Grid) {
  return {
    hard_edges: styleOf(grid).hardEdges,
    mean_region: textureOf(grid).meanRegion,
    noise: isolatedShare(grid),
  };
}

export type BackdropAssessment = AssetAssessment<BackdropKey>;

/** 越界量 ÷ 尺度之和；都在区间内即合格。 */
export function assessBackdrop(grid: Grid, fidelity: number): BackdropAssessment {
  const values = { ...backdropReadings(grid), fidelity: Math.round(fidelity * 1000) / 1000 };
  const judged = assessByIntervals(BACKDROP_MODEL, BACKDROP_JUDGED, values);
  // 只记录的读数不越界。
  return { ...judged, values, gaps: { ...judged.gaps, mean_region: 0 } };
}

/** 背景件的属性：名称（场景）、尺寸、颜色数、读数与判定；链路身份由链路另加。 */
export function backdropAttributes(title: string, size: ArtSize, grid: Grid, fidelity: number): AttributeValues {
  const a = assessBackdrop(grid, fidelity);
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
  for (const [name, value] of Object.entries({ colors: gridStats(grid).colors, ...backdropReadings(grid) }))
    if (attributes[name] !== value) problems.push(`属性 ${name} 为 ${String(attributes[name])}，背景实际为 ${value}`);
  return problems;
}
