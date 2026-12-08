// 角色层「OpenAI 角色」（B2-0017 §4）：每张候选按卡（主体、取景、互动、配饰）买一张透明底的前景层——同一张画的角色那一层，
// 角色按取景放在画面里，被画边裁掉的部分不画。提示词锁定画布网格，还原只裁不缩（`grid.ts`，取景框是整张画布裁成预设
// 宽高比，位置保留），合并到颜色数；角色评估合格的按挑选规则挑，落成角色件（画面大小的透明层）。与背景同种子即同卡。付费。
import { defineJob, z } from "@erp4/sdk";
import { EMPTY_CELL } from "../../../../shared/palette.ts";
import { assessSprite, type SpriteKey, spriteAttributes } from "../../sprite.ts";
import type { ChainInfo } from "../kit.ts";
import { type AssetKind, assetLanding } from "./asset.ts";
import { GRID_NOTE_COLUMNS, gridNotes, restoreOnGrid } from "./grid.ts";
import { FRAMING_TITLES } from "./look.ts";
import { PAID_SHAPE, type PaidChainSpec, type PaidCommon, paidDraft, paidParams, runPaidChain } from "./orchestrate.ts";
import { spriteLabels } from "./pixel.ts";
import { spritePrompt } from "./prompts.ts";
import { aspectCrop } from "./restore.ts";

export const OPENAI_SPRITE_ASSET: ChainInfo = {
  key: "sprite_openai",
  title: "OpenAI 角色",
  version: 4,
  source_kind: "generated",
};

/** 角色件名称（主体原文）的长度上限。 */
export const SPRITE_TITLE_MAX = 200;
/** 角色层的颜色数上限：合成时背景至少还要 4 色（38×52 的颜色上限 19 − 14 − 描边色 ≥ 4）。 */
export const SPRITE_COLORS_MAX = 14;

const { subject_en, framing, quality } = PAID_SHAPE;
const Params = paidParams(
  {
    subject_en,
    framing,
    quality,
    colors: z
      .int()
      .min(4)
      .max(SPRITE_COLORS_MAX)
      .default(12)
      .meta({
        title: "颜色数",
        description: `还原后合并到至多几色（4–${SPRITE_COLORS_MAX}，默认 12），也写进提示词；留出的颜色给合成时的背景`,
      }),
  },
  { candidates: { min: 1, max: 4, default: 2 }, count: 1 },
  ["s38x52"],
);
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
  assess: assessSprite,
  attributes: spriteAttributes,
};

const spec: PaidChainSpec<P> = {
  chain: OPENAI_SPRITE_ASSET,
  landing: assetLanding(SPRITE),
  image: (card, size, params, bans) => ({
    prompt: spritePrompt(card, size, params.colors as number, bans),
    background: "transparent",
  }),
  restore(image, size, _params, card) {
    const found = spriteLabels(image);
    if (!found.ok) return found;
    const frame = aspectCrop({ x: 0, y: 0, w: image.width, h: image.height }, size.width, size.height);
    const r = restoreOnGrid(image, found.labels, frame, found.box, size, card.colors);
    if (!r.ok) return r;
    if (r.grid.rows.every((row) => row.replaceAll(EMPTY_CELL, "") === ""))
      return { ok: false, problem: "还原后画面里没有角色" };
    return {
      ok: true,
      candidate: {
        grid: r.grid,
        fidelity: r.fidelity,
        detail: `${FRAMING_TITLES[card.framing]}，还原 ${r.cols}×${r.rows}，合并 ${r.merged} 色`,
        attributes: {
          framing: card.framing,
          ...(card.interaction === null ? {} : { interaction: card.interaction }),
        },
      },
      notes: { background: found.background, share: `${Math.round(found.share * 1000) / 10}%`, ...gridNotes(r) },
    };
  },
  noteColumns: [{ key: "background", label: "原图背景" }, { key: "share", label: "角色占原图" }, ...GRID_NOTE_COLUMNS],
};

/** 抽卡与提示词的预览（工具 `art_card`），与链路的「抽卡」步骤同一份逻辑。 */
export const OPENAI_SPRITE_DRAFT = paidDraft(Params, spec);

export const spriteOpenai = defineJob({
  type: `bead_bus2.${OPENAI_SPRITE_ASSET.key}`,
  title: OPENAI_SPRITE_ASSET.title,
  description:
    "每张候选按卡（主体、取景、互动）买一张透明底的角色层：角色按取景画在画面里，提示词锁定 38×52 网格；还原只裁不缩并合并到颜色数；角色评估（孤立像素、描边、保真）合格的按挑选规则挑，落成角色件。付费（每张候选一张 low 图约 0.006 USD）",
  kind: "PRODUCTION",
  execution: "ORCHESTRATED",
  product: "sprite",
  max_items: 4,
  child_types: ["images.generate"],
  paid: true,
  errors: ["BEAD_BUS2_NO_CANDIDATE", "BEAD_BUS2_ASSET_NOT_ADMITTED"],
  params: Params,
  steps: [
    { key: "draw", title: "抽卡与提示词" },
    { key: "restore", title: "还原" },
  ],
  timeout_ms: 600_000,
  run: (ctx, params) => runPaidChain(ctx, params as P, spec),
});
