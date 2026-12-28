// 旧角色件的内容校验（B2-0017）：画面大小的透明层，一格一珠，原件同画作（`artworkPng`，空格透明）。已停止生产，读数只用来
// 核对库存件的属性与原件一致。
import type { AttributeValues } from "@erp4/sdk";
import { gridStats } from "../../shared/artwork/admission.ts";
import { lightness } from "../../shared/artwork/color.ts";
import type { Grid } from "../../shared/artwork/image.ts";
import { ART_SIZES } from "../../shared/artwork/sizes.ts";
import { EMPTY_CELL } from "../../shared/core/palette.ts";
import { isolatedShare } from "../../shared/features/index.ts";
import { readArtworkPng } from "./artwork-file.ts";

/** 明度（L*）低于它的颜色算深色描边。 */
const OUTLINE_LIGHTNESS = 35;

/** 剪影格（非空、四邻有空格）里深色格的比例；画外不算空格（被画边裁掉的地方没有描边）。 */
export function outlineShare(grid: Grid): number {
  const at = (x: number, y: number) =>
    x < 0 || y < 0 || x >= grid.width || y >= grid.height ? null : ((grid.rows[y] as string)[x] as string);
  let [edge, dark] = [0, 0];
  for (let y = 0; y < grid.height; y++)
    for (let x = 0; x < grid.width; x++) {
      const key = (grid.rows[y] as string)[x] as string;
      if (key === EMPTY_CELL) continue;
      if (![at(x + 1, y), at(x - 1, y), at(x, y + 1), at(x, y - 1)].includes(EMPTY_CELL)) continue;
      edge++;
      if (lightness(key) < OUTLINE_LIGHTNESS) dark++;
    }
  if (edge === 0) throw new RangeError("outline share needs at least one bead");
  return Math.round((dark / edge) * 1000) / 1000;
}

/** 由网格量得的角色读数。 */
export function spriteReadings(grid: Grid) {
  return { noise: isolatedShare(grid), outline: outlineShare(grid) };
}

/** 主体占比：非空格占画面的比例（只记录、不判）。 */
export function coverageOf(grid: Grid): number {
  const empty = grid.rows.join("").split(EMPTY_CELL).length - 1;
  return Math.round((1 - empty / (grid.width * grid.height)) * 1000) / 1000;
}

/** `sprite.validate_content`：调色板 PNG、尺寸等于属性里的预设、至少一颗珠子、量得的读数与属性一致。 */
export function validateSpriteContent(content: Uint8Array, attributes: AttributeValues): readonly string[] {
  const read = readArtworkPng(content);
  if ("problems" in read) return read.problems;
  const size = ART_SIZES.find((s) => s.key === attributes.size);
  if (size === undefined) return [`属性 size 为 ${String(attributes.size)}，不是预设尺寸`];
  const { grid } = read;
  if (grid.width !== size.width || grid.height !== size.height)
    return [`原件 ${grid.width}×${grid.height}，预设 ${size.key} 是 ${size.width}×${size.height}`];
  if (grid.rows.every((r) => r.replaceAll(EMPTY_CELL, "") === "")) return ["角色层没有一颗珠子"];
  const problems: string[] = [];
  for (const [name, value] of Object.entries({
    colors: gridStats(grid).colors,
    coverage: coverageOf(grid),
    ...spriteReadings(grid),
  }))
    if (attributes[name] !== value) problems.push(`属性 ${name} 为 ${String(attributes[name])}，角色实际为 ${value}`);
  return problems;
}
