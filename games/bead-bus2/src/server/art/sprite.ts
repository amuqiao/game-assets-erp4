// 角色件（B2-0017 §2、§4）：透明底的调色板像素画，一格一珠，格数就是模型自带的格数（不缩放）；原件同画作
// （`artworkPng`，空格透明）。角色评估只看「拿去合成合不合格」：高（格）、孤立像素率（杂点）、描边占比（剪影格是深色的
// 比例，闭合的深描边让角色从背景里跳出来）、保真分。区间是带版本的可调常量（`SPRITE_MODEL`），改区间即版本 +1；测试不锁
// 区间值。
import type { AttributeValues } from "@erp4/sdk";
import { isolatedShare } from "../../shared/features/index.ts";
import { EMPTY_CELL } from "../../shared/palette.ts";
import { gridStats } from "./admission.ts";
import { readArtworkPng } from "./artwork-file.ts";
import { type AssetAssessment, type AssetModel, assessByIntervals } from "./asset-model.ts";
import type { Grid } from "./image.ts";
import { lightness } from "./process/index.ts";

export const SPRITE_KEYS = ["height", "noise", "outline", "fidelity"] as const;
export type SpriteKey = (typeof SPRITE_KEYS)[number];

/** 明度（L*）低于它的颜色算深色描边（同角色合成链路的描边判定）。 */
export const OUTLINE_LIGHTNESS = 35;
/** 角色格数的上限（每边）：合成时左右各最多裁 20%、底边最多裁 30%，再大就装不进 38×52。 */
export const SPRITE_SIDE_MAX = 64;

/**
 * 角色评估 `s1` 版本 1（2026-12-08）：初值按已买的 4 张角色原图量得（还原到自带格子、合并到 12 色）。高 49–61 格；
 * 孤立像素率 0.053–0.108（0.108 那张是花纹最碎的一张）；描边占比 0.98–1；保真分 0.87–0.94。直接还原到高 44 格的对照
 * 四项全部更差（保真 0.80–0.88、孤立 0.063–0.138、描边 0.92–0.99）。
 */
export const SPRITE_MODEL: AssetModel<SpriteKey> = Object.freeze({
  key: "s1",
  version: 1,
  intervals: Object.freeze<Record<SpriteKey, readonly [number, number]>>({
    height: [36, SPRITE_SIDE_MAX],
    noise: [0, 0.1],
    outline: [0.9, 1],
    fidelity: [0.85, 1],
  }),
  scale: Object.freeze<Record<SpriteKey, number>>({ height: 4, noise: 0.019, outline: 0.05, fidelity: 0.05 }),
});

/** 剪影格（非空、四邻有空格或画外）里深色格的比例。 */
export function outlineShare(grid: Grid): number {
  const at = (x: number, y: number) =>
    x < 0 || y < 0 || x >= grid.width || y >= grid.height ? EMPTY_CELL : ((grid.rows[y] as string)[x] as string);
  let [edge, dark] = [0, 0];
  for (let y = 0; y < grid.height; y++)
    for (let x = 0; x < grid.width; x++) {
      const key = at(x, y);
      if (key === EMPTY_CELL) continue;
      if (![at(x + 1, y), at(x - 1, y), at(x, y + 1), at(x, y - 1)].includes(EMPTY_CELL)) continue;
      edge++;
      if (lightness(key) < OUTLINE_LIGHTNESS) dark++;
    }
  if (edge === 0) throw new RangeError("outline share needs at least one bead");
  return Math.round((dark / edge) * 1000) / 1000;
}

/** 由网格量得的角色读数（保真分另给）。 */
export function spriteReadings(grid: Grid) {
  return { height: grid.height, noise: isolatedShare(grid), outline: outlineShare(grid) };
}

export type SpriteAssessment = AssetAssessment<SpriteKey>;

export function assessSprite(grid: Grid, fidelity: number): SpriteAssessment {
  return assessByIntervals(SPRITE_MODEL, SPRITE_KEYS, {
    ...spriteReadings(grid),
    fidelity: Math.round(fidelity * 1000) / 1000,
  });
}

/** 角色件的属性：名称（主体）、格数、颜色数、读数与判定；链路身份由链路另加。 */
export function spriteAttributes(title: string, grid: Grid, fidelity: number): AttributeValues {
  const a = assessSprite(grid, fidelity);
  return {
    title,
    width: grid.width,
    colors: gridStats(grid).colors,
    ...a.values,
    sprite_model: SPRITE_MODEL.key,
    sprite_model_version: SPRITE_MODEL.version,
    sprite_hit: a.hit,
    sprite_loss: a.loss,
  };
}

/** `sprite.validate_content`：调色板 PNG、每边不超过上限、四周不全空（包围盒贴边）、量得的读数与属性一致。 */
export function validateSpriteContent(content: Uint8Array, attributes: AttributeValues): readonly string[] {
  const read = readArtworkPng(content);
  if ("problems" in read) return read.problems;
  const { grid } = read;
  if (grid.width > SPRITE_SIDE_MAX || grid.height > SPRITE_SIDE_MAX)
    return [`原件 ${grid.width}×${grid.height}，每边至多 ${SPRITE_SIDE_MAX} 格`];
  const filled = (s: string) => s.replaceAll(EMPTY_CELL, "") !== "";
  const column = (x: number) => grid.rows.map((r) => r[x]).join("");
  if (!filled(grid.rows[0] as string) || !filled(grid.rows[grid.height - 1] as string))
    return ["角色须贴满包围盒：首行或末行全空"];
  if (!filled(column(0)) || !filled(column(grid.width - 1))) return ["角色须贴满包围盒：首列或末列全空"];
  const problems: string[] = [];
  for (const [name, value] of Object.entries({
    width: grid.width,
    colors: gridStats(grid).colors,
    ...spriteReadings(grid),
  }))
    if (attributes[name] !== value) problems.push(`属性 ${name} 为 ${String(attributes[name])}，角色实际为 ${value}`);
  return problems;
}
