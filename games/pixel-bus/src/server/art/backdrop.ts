// 旧背景件的内容校验（B2-0017）：铺满的调色板像素画，格数等于预设尺寸，原件同画作（`artworkPng`）。已停止生产，读数只用来
// 核对库存件的属性与原件一致。
import type { AttributeValues } from "@erp4/sdk";
import { gridStats } from "../../shared/artwork/admission.ts";
import type { Grid } from "../../shared/artwork/image.ts";
import { ART_SIZES } from "../../shared/artwork/sizes.ts";
import { textureOf } from "../../shared/artwork/texture.ts";
import { EMPTY_CELL } from "../../shared/core/palette.ts";
import { isolatedShare } from "../../shared/features/index.ts";
import { readArtworkPng } from "./artwork-file.ts";
import { styleOf } from "./style.ts";

/** 由网格量得的背景读数。 */
export function backdropReadings(grid: Grid) {
  return {
    hard_edges: styleOf(grid).hardEdges,
    mean_region: textureOf(grid).meanRegion,
    noise: isolatedShare(grid),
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
