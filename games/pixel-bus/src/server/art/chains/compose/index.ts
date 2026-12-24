// 合成链路「角色＋背景合成」（B2-0017 §5）：把一个角色件（画面大小的透明层）盖在一个背景件上，落成来源为「合成」的
// 画作。三步：① 描边环——背景里与角色浅色格上下左右相邻的格改成描边色（角色最常见的深色剪影色，没有就用黑），让角色从
// 背景里跳出来；② 颜色预算——角色的颜色（含描边色）原样保留，背景只在看得见的格里合并到「颜色上限 − 角色色数」；
// ③ 近色先复用角色色，共享色不重复占预算；只合并新增背景色。免费、确定，复用已出的角色与背景。

import { defineJob, type GameContext, type InputItem, itemRef, z } from "@erp4/sdk";
import { EMPTY_CELL, PALETTE } from "../../../../shared/core/palette.ts";
import { JOB_NAMESPACE } from "../../../../shared/game.ts";
import { PICTURE_MIN_DELTA_E } from "../../../../shared/limits.ts";
import { sizeOf } from "../../../../shared/sizes.ts";
import { readArtworkPng } from "../../artwork-file.ts";
import { paletteDistance } from "../../color.ts";
import type { Grid } from "../../image.ts";
import { mergeToN } from "../../merge.ts";
import { lightness } from "../../regions.ts";
import { step } from "../../report-parts.ts";
import { ART_CRAFT_SIZES, ART_SIZES, artSizeByKey, layerPalette } from "../../sizes.ts";
import { OUTLINE_LIGHTNESS } from "../../sprite.ts";
import { type ChainInfo, finishSingle, singleParams } from "../kit.ts";

export const COMPOSE: ChainInfo = {
  key: "art_compose",
  title: "已有素材合成",
  version: 3,
  source_kind: "composed",
};

/** 合成至少包含一个角色色及画幅要求的背景色，受理时再按所选尺寸收窄。 */
export const MIN_COMPOSE_COLORS = Math.min(...ART_SIZES.map((size) => layerPalette(size).backgroundMin + 1));
export const MAX_COMPOSE_COLORS = Math.max(...ART_SIZES.map((size) => size.colors.max));
/** 没有深色剪影色时的描边色：黑。 */
const DEFAULT_OUTLINE = "a";

const Params = singleParams(
  {
    sprite: itemRef("sprite").meta({ title: "角色", description: "盖在上面的角色件（画面大小的透明层）" }),
    backdrop: itemRef("backdrop").meta({ title: "背景", description: "垫在下面的背景件；尺寸须与角色相同" }),
    colors: z
      .int()
      .min(MIN_COMPOSE_COLORS)
      .max(MAX_COMPOSE_COLORS)
      .optional()
      .meta({ title: "颜色上限", description: "合成后至多几色；不填取预设尺寸的上限" }),
  },
  ART_CRAFT_SIZES.art_compose,
  "SCENE",
).superRefine((p, ctx) => {
  const size = artSizeByKey(p.size);
  const min = Math.max(size.colors.min, layerPalette(size).backgroundMin + 1);
  if (p.colors !== undefined && (p.colors < min || p.colors > size.colors.max))
    ctx.addIssue({
      code: "custom",
      path: ["colors"],
      message: `${size.title} 合成颜色上限须在 ${min}–${size.colors.max} 色之间`,
    });
});
type P = z.output<typeof Params>;

const keyIndex = new Map(PALETTE.map((c, i) => [c.key, i]));
const indexOf = (key: string) => keyIndex.get(key) as number;

export type Composed =
  | {
      readonly ok: true;
      readonly grid: Grid;
      /** 描边色与描边环的格数。 */
      readonly outline: string;
      readonly ring: number;
      /** 角色的颜色（含描边色）与背景分到的颜色预算。 */
      readonly spriteColors: readonly string[];
      readonly budget: number;
      /** 改成角色色的背景色（背景色 → 角色色）。 */
      readonly remapped: Readonly<Record<string, string>>;
    }
  | { readonly ok: false; readonly problem: string };

const NEIGHBOURS_4 = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;

/** 角色层盖在背景上（两张同尺寸），颜色合计不超过 `limit`。 */
export function composeLayers(sprite: Grid, backdrop: Grid, limit: number): Composed {
  if (sprite.width !== backdrop.width || sprite.height !== backdrop.height)
    return {
      ok: false,
      problem: `角色 ${sprite.width}×${sprite.height} 与背景 ${backdrop.width}×${backdrop.height} 尺寸不同`,
    };
  const { width, height } = sprite;
  const at = (g: Grid, x: number, y: number) =>
    x < 0 || y < 0 || x >= width || y >= height ? null : ((g.rows[y] as string)[x] as string);
  const isSprite = (x: number, y: number) => {
    const c = at(sprite, x, y);
    return c !== null && c !== EMPTY_CELL;
  };

  // 描边色：剪影格（四邻在画内且是空格）里最常见的深色；没有用黑。
  const darkCounts = new Map<string, number>();
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const c = at(sprite, x, y) as string;
      if (c === EMPTY_CELL || lightness(c) >= OUTLINE_LIGHTNESS) continue;
      if (NEIGHBOURS_4.some(([dx, dy]) => at(sprite, x + dx, y + dy) === EMPTY_CELL))
        darkCounts.set(c, (darkCounts.get(c) ?? 0) + 1);
    }
  const outline =
    [...darkCounts].sort((a, b) => b[1] - a[1] || indexOf(a[0]) - indexOf(b[0]))[0]?.[0] ?? DEFAULT_OUTLINE;

  // 描边环：空格里与角色浅色格上下左右相邻的格（4 邻域：描边是斜向走台阶的单像素线，8 邻域会把台阶角补厚）。
  const ring = new Set<number>();
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if (isSprite(x, y)) continue;
      const touches = NEIGHBOURS_4.some(([dx, dy]) => {
        const c = at(sprite, x + dx, y + dy);
        return c !== null && c !== EMPTY_CELL && lightness(c) >= OUTLINE_LIGHTNESS;
      });
      if (touches) ring.add(y * width + x);
    }

  const spriteColors = new Set<string>();
  for (const row of sprite.rows) for (const c of row) if (c !== EMPTY_CELL) spriteColors.add(c);
  if (spriteColors.size === 0) return { ok: false, problem: "角色件里没有一颗珠子" };
  if (ring.size > 0) spriteColors.add(outline);
  const budget = limit - spriteColors.size;
  const preset = sizeOf(width, height);
  // 诊断工具也允许传入局部网格，只有登记画幅可使用对应的生产预算。
  if (preset && limit > preset.colors.max)
    return { ok: false, problem: `${width}×${height} 颜色上限不能超过 ${preset.colors.max}` };
  const backgroundMin = preset ? layerPalette(artSizeByKey(preset.key)).backgroundMin : 4;
  if (budget < backgroundMin)
    return {
      ok: false,
      problem: `角色用了 ${spriteColors.size} 色（含描边），颜色上限 ${limit} 只给背景留 ${budget} 色（至少 ${backgroundMin}）`,
    };

  // 背景只在看得见的格里合并到预算。
  const covered = (x: number, y: number) => isSprite(x, y) || ring.has(y * width + x);
  const visible: Grid = {
    width,
    height,
    rows: backdrop.rows.map((row, y) =>
      [...row].map((c, x) => (covered(x, y) || c === EMPTY_CELL ? EMPTY_CELL : c)).join(""),
    ),
  };
  if (visible.rows.some((row, y) => [...row].some((c, x) => c === EMPTY_CELL && !covered(x, y))))
    return { ok: false, problem: "背景有空格（背景应铺满）" };
  // 先复用角色的近色，再量化背景新增色。共享色已占角色的名额，不重复挤占背景预算。
  // 固定角色色的做法与 libimagequant 的 fixed colors 一致；这里复用现有网格合色，不引入通用量化器。
  const remapped: Record<string, string> = {};
  const backdropColors = new Set<string>();
  for (const row of visible.rows) for (const c of row) if (c !== EMPTY_CELL) backdropColors.add(c);
  for (const b of backdropColors) {
    if (spriteColors.has(b)) continue;
    let best: { key: string; d: number } | null = null;
    for (const s of spriteColors) {
      const d = paletteDistance(indexOf(b), indexOf(s));
      if (d < PICTURE_MIN_DELTA_E && (best === null || d < best.d)) best = { key: s, d };
    }
    if (best !== null) remapped[b] = best.key;
  }
  const reused: Grid = {
    ...visible,
    rows: visible.rows.map((row) => [...row].map((c) => remapped[c] ?? c).join("")),
  };
  const novel: Grid = {
    ...reused,
    rows: reused.rows.map((row) => [...row].map((c) => (spriteColors.has(c) ? EMPTY_CELL : c)).join("")),
  };
  const merged = mergeToN(novel, budget).grid;

  const rows = Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (_, x) => {
      if (isSprite(x, y)) return at(sprite, x, y) as string;
      if (ring.has(y * width + x)) return outline;
      const b = at(reused, x, y) as string;
      return spriteColors.has(b) ? b : (at(merged, x, y) as string);
    }).join(""),
  );
  return {
    ok: true,
    grid: { width, height, rows },
    outline,
    ring: ring.size,
    spriteColors: [...spriteColors],
    budget,
    remapped,
  };
}

function readLayer(item: InputItem, what: string): Grid | string {
  const read = readArtworkPng(item.content);
  return "problems" in read ? `${what}原件读不了：${read.problems.join("；")}` : read.grid;
}

export const artCompose = defineJob({
  type: `${JOB_NAMESPACE}.${COMPOSE.key}`,
  title: COMPOSE.title,
  description: "选择已有的画作角色和背景，直接合成，不重新生成图片。",
  kind: "PRODUCTION",
  execution: "LEAF",
  product: "artwork",
  inputs: ["sprite", "backdrop"],
  max_items: 1,
  errors: ["PIXEL_BUS_ARTWORK_NOT_ADMITTED"],
  params: Params,
  timeout_ms: 60_000,
  execute: async (ctx: GameContext<P>, p: P) => {
    const seed = p.seed ?? ctx.seed();
    const size = artSizeByKey(p.size);
    const [spriteItem, backdropItem] = [await ctx.readInput("sprite"), await ctx.readInput("backdrop")];
    for (const [item, what] of [
      [spriteItem, "角色"],
      [backdropItem, "背景"],
    ] as const)
      if (item.attributes.size !== size.key)
        return ctx.fail(
          "PIXEL_BUS_ARTWORK_NOT_ADMITTED",
          `${what}的尺寸 ${String(item.attributes.size)} 不是 ${size.title}`,
        );
    const sprite = readLayer(spriteItem, "角色");
    const backdrop = readLayer(backdropItem, "背景");
    if (typeof sprite === "string") return ctx.fail("PIXEL_BUS_ARTWORK_NOT_ADMITTED", sprite);
    if (typeof backdrop === "string") return ctx.fail("PIXEL_BUS_ARTWORK_NOT_ADMITTED", backdrop);
    const composed = composeLayers(sprite, backdrop, p.colors ?? size.colors.max);
    if (!composed.ok) return ctx.fail("PIXEL_BUS_ARTWORK_NOT_ADMITTED", composed.problem);
    const spriteTitle = String(spriteItem.attributes.title);
    const remapped = Object.entries(composed.remapped).map(([b, s]) => `${b}→${s}`);
    const detail = `角色 ${composed.spriteColors.length} 色（含描边 ${composed.outline}，环 ${composed.ring} 格），背景预算 ${composed.budget} 色${remapped.length > 0 ? `，近色归并 ${remapped.join(" ")}` : ""}`;
    // 卡不复制：经来源 `sprite.card` 查（能推出的不存，同取景，B2-0017 §3）；报告里写出来方便看。
    const card = spriteItem.attributes.card;
    return finishSingle(
      ctx,
      COMPOSE,
      { ...p, composition: "SCENE" },
      seed,
      { grid: composed.grid, fidelity: null, title: spriteTitle, detail },
      {
        before: [
          step("合成", detail, [
            {
              kind: "LIST",
              title: "合成来源",
              entries: [
                `角色：${spriteTitle}（${spriteItem.item_id}）`,
                `背景：${String(backdropItem.attributes.title)}（${backdropItem.item_id}）`,
                ...(typeof card === "string" ? [`角色卡：${card}`] : []),
              ],
            },
          ]),
        ],
      },
    );
  },
});
