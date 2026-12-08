// 角色件（B2-0017 §3、§4）：画面大小的透明层（预设尺寸），角色画在它在画面里的位置，一格一珠；原件同画作（`artworkPng`，
// 空格透明）。角色评估只看「拿去合成合不合格」：孤立像素率（杂点）、描边占比（剪影格是深色的比例，闭合的深描边让角色从
// 背景里跳出来；画边不算剪影）、保真分。区间是带版本的可调常量（`SPRITE_MODEL`），改区间即版本 +1；测试不锁区间值。
import type { AttributeValues } from "@erp4/sdk";
import { isolatedShare } from "../../shared/features/index.ts";
import { EMPTY_CELL } from "../../shared/palette.ts";
import { gridStats } from "./admission.ts";
import { readArtworkPng } from "./artwork-file.ts";
import { type AssetAssessment, type AssetModel, assessByIntervals } from "./asset-model.ts";
import type { Grid } from "./image.ts";
import { lightness } from "./process/index.ts";
import { ART_SIZES, type ArtSize } from "./sizes.ts";

export const SPRITE_KEYS = ["noise", "outline", "fidelity"] as const;
export type SpriteKey = (typeof SPRITE_KEYS)[number];

/** 明度（L*）低于它的颜色算深色描边（同角色合成链路的描边判定）。 */
export const OUTLINE_LIGHTNESS = 35;
/**
 * 角色评估 `s2` 版本 1（2026-12-08）：角色件改成画面大小的透明层后去掉「高」（格数固定为预设）；其余三项的区间沿用
 * `s1`（按已买的 4 张角色原图量得：孤立像素率 0.053–0.108、描边占比 0.98–1、保真分 0.87–0.94）。
 */
export const SPRITE_MODEL: AssetModel<SpriteKey> = Object.freeze({
  key: "s2",
  version: 1,
  intervals: Object.freeze<Record<SpriteKey, readonly [number, number]>>({
    noise: [0, 0.1],
    outline: [0.9, 1],
    fidelity: [0.85, 1],
  }),
  scale: Object.freeze<Record<SpriteKey, number>>({ noise: 0.019, outline: 0.05, fidelity: 0.05 }),
});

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

/** 由网格量得的角色读数（保真分另给）。 */
export function spriteReadings(grid: Grid) {
  return { noise: isolatedShare(grid), outline: outlineShare(grid) };
}

/** 主体占比：非空格占画面的比例（只记录、不判，B2-0017 §3）。 */
export function coverageOf(grid: Grid): number {
  const empty = grid.rows.join("").split(EMPTY_CELL).length - 1;
  return Math.round((1 - empty / (grid.width * grid.height)) * 1000) / 1000;
}

export type SpriteAssessment = AssetAssessment<SpriteKey>;

export function assessSprite(grid: Grid, fidelity: number): SpriteAssessment {
  return assessByIntervals(SPRITE_MODEL, SPRITE_KEYS, {
    ...spriteReadings(grid),
    fidelity: Math.round(fidelity * 1000) / 1000,
  });
}

/** 角色件的属性：名称（主体）、尺寸、颜色数、读数与判定；取景、互动与链路身份由链路另加。 */
export function spriteAttributes(title: string, size: ArtSize, grid: Grid, fidelity: number): AttributeValues {
  const a = assessSprite(grid, fidelity);
  return {
    title,
    size: size.key,
    colors: gridStats(grid).colors,
    coverage: coverageOf(grid),
    ...a.values,
    sprite_model: SPRITE_MODEL.key,
    sprite_model_version: SPRITE_MODEL.version,
    sprite_hit: a.hit,
    sprite_loss: a.loss,
  };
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
