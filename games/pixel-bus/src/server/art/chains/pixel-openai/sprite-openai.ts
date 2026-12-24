// 角色层「OpenAI 角色」（B2-0017 §4）：一个种子一张图。按卡写的设计（模板 `images.sprite` 用主体和配色）买一张透明底的
// 前景层——同一张画的角色那一层，角色按取景放在画面里，被画边裁掉的部分不画。提示词锁定画布网格，按实测格距裁切或双密度合读（`grid.ts`，
// 取景框是整张画布裁成预设宽高比，位置保留），合并到颜色数；角色评估合格即落成角色件（画面大小的透明层）。与背景复用同一张
// 创意卡可以共享题材。多张用批量（`batch.ts`）。付费。
import { z } from "@erp4/sdk";
import { EMPTY_CELL } from "../../../../shared/core/palette.ts";
import { SPRITE_LOSS } from "../../preferences.ts";
import { ART_CRAFT_SIZES, ART_SIZES, layerPalette } from "../../sizes.ts";
import { assessSprite, SPRITE_MODEL, type SpriteKey, spriteAttributes } from "../../sprite.ts";
import type { ChainInfo } from "../kit.ts";
import { type AssetKind, assetLanding } from "./asset.ts";
import { GRID_NOTE_COLUMNS, gridNotes, restoredDetail, restoreOnGrid } from "./grid.ts";
import { definePaidChain, PAID_SHAPE, type PaidChainSpec, type PaidCommon } from "./orchestrate.ts";
import { spriteLabels } from "./pixel.ts";
import { aspectCrop } from "./restore.ts";

export const OPENAI_SPRITE_ASSET: ChainInfo = {
  key: "sprite_openai",
  title: "AI 角色生成",
  version: 12,
  source_kind: "generated",
};

/** 角色件名称（主体原文）的长度上限。 */
export const SPRITE_TITLE_MAX = 200;
/** 角色层的颜色数上限：画幅上限扣除背景预算与描边，具体值由 layerPalette 决定。 */
export const SPRITE_COLORS_MAX = Math.max(...ART_SIZES.map((s) => layerPalette(s).spriteMax));

const { brief, quality } = PAID_SHAPE;

/** 角色层的旋钮（单张与批量共用）。 */
export const SPRITE_SHAPE = {
  brief,
  quality,
  colors: z.int().min(2).max(SPRITE_COLORS_MAX).optional().meta({
    title: "颜色上限",
    description: "还原后的颜色上限，随画幅保留背景与描边预算；17×18 为 2–3，其余上限随尺寸变化。留空按画幅选择",
  }),
};
/** 角色层支持的尺寸。 */
export const SPRITE_SIZES = ART_CRAFT_SIZES.sprite_openai;

type P = PaidCommon;

/** 角色这种素材：读数列、评估与属性（B2-0017 §3、§4）。 */
const SPRITE: AssetKind<SpriteKey> = {
  title: "角色",
  titleMax: SPRITE_TITLE_MAX,
  columns: [
    { key: "noise", label: "孤立像素率", percent: true },
    { key: "outline", label: "描边占比", percent: true },
    { key: "fidelity", label: "保真分", percent: true },
  ],
  model: SPRITE_MODEL,
  assess: assessSprite,
  attributes: spriteAttributes,
};

const spec: PaidChainSpec<P> = {
  chain: OPENAI_SPRITE_ASSET,
  description: "生成透明背景的画作角色，可搭配不同背景反复合成。",
  shape: SPRITE_SHAPE,
  sizes: SPRITE_SIZES,
  landing: assetLanding("sprite", SPRITE),
  preference: SPRITE_LOSS.id,
  what: "角色件",
  image: "sprite",
  restore(image, size, _params, drafted) {
    const found = spriteLabels(image);
    if (!found.ok) return found;
    const frame = aspectCrop({ x: 0, y: 0, w: image.width, h: image.height }, size.width, size.height);
    const r = restoreOnGrid(image, found.labels, frame, found.box, size, drafted.colors, "sprite");
    if (!r.ok) return r;
    if (r.grid.rows.every((row) => row.replaceAll(EMPTY_CELL, "") === ""))
      return { ok: false, problem: "还原后画面里没有角色" };
    return {
      ok: true,
      candidate: {
        grid: r.grid,
        fidelity: r.fidelity,
        detail: restoredDetail(r, size),
      },
      notes: { background: found.background, share: `${Math.round(found.share * 1000) / 10}%`, ...gridNotes(r) },
    };
  },
  noteColumns: [{ key: "background", label: "原图背景" }, { key: "share", label: "角色占原图" }, ...GRID_NOTE_COLUMNS],
};

/** 单张 Job、批量 Job 与抽卡预览（`definePaidChain`）。 */
export const SPRITE_CHAIN = definePaidChain(spec);
export const spriteOpenai = SPRITE_CHAIN.job;
