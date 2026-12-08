// 整张出图「OpenAI 像素画」（B2-0017 §4）：按卡（主体、取景、互动、场景、配色、配饰）要 gpt-image 一张图画完主体与场景，
// 提示词锁定预设网格；还原只裁不缩（`grid.ts`），合并到颜色上限；共用评估器评估、共用选择器挑选后落成画作。导入链路也
// 用这里的按已知格数还原（`restorePixelArt`）。付费。
import { defineJob } from "@erp4/sdk";
import type { RgbaImage } from "@erp4/sdk/png";
import type { ArtSize } from "../../sizes.ts";
import type { ChainInfo } from "../kit.ts";
import { GRID_NOTE_COLUMNS, gridNotes, restoreOnGrid } from "./grid.ts";
import { FRAMING_TITLES } from "./look.ts";
import { PAID_SHAPE, type PaidChainSpec, type PaidCommon, paidDraft, paidParams, runPaidChain } from "./orchestrate.ts";
import { sceneLabels, tidy } from "./pixel.ts";
import { wholePrompt } from "./prompts.ts";
import { aspectCrop, cellAgreement, restoreGrid, trimBorders } from "./restore.ts";

export const PIXEL_OPENAI: ChainInfo = {
  key: "art_pixel_openai",
  title: "OpenAI 像素画",
  version: 13,
  source_kind: "generated",
};

const Params = paidParams(PAID_SHAPE, { candidates: { min: 1, max: 6, default: 2 }, count: 1 });
type P = PaidCommon;

/** 按已知格数把整张图还原成预设尺寸（导入放大的像素画用：格数已知、不量格距），合并到颜色上限。 */
export function restorePixelArt(image: RgbaImage, size: ArtSize, params: { readonly colors: number }) {
  const labels = sceneLabels(image);
  const box = aspectCrop(trimBorders(image), size.width, size.height);
  const restored = restoreGrid(image, labels, box, size.width, size.height);
  const tidied = tidy(restored.grid, params.colors);
  const fidelity = cellAgreement(restored, tidied.grid, tidied.recolor);
  return { restored, tidied, fidelity, box };
}

const spec: PaidChainSpec<P> = {
  chain: PIXEL_OPENAI,
  image: (card, size, _params, bans) => ({ prompt: wholePrompt(card, size, bans), background: "opaque" }),
  restore(image, size, _params, card) {
    const frame = aspectCrop(trimBorders(image), size.width, size.height);
    const r = restoreOnGrid(image, sceneLabels(image), frame, frame, size, card.colors);
    if (!r.ok) return r;
    return {
      ok: true,
      candidate: {
        grid: r.grid,
        fidelity: r.fidelity,
        detail: `${FRAMING_TITLES[card.framing]}，还原 ${r.cols}×${r.rows}，合并 ${r.merged} 色`,
        attributes: { framing: card.framing },
      },
      notes: gridNotes(r),
    };
  },
  noteColumns: GRID_NOTE_COLUMNS,
};

/** 抽卡与提示词的预览（工具 `art_card`），与链路的「抽卡」步骤同一份逻辑。 */
export const PIXEL_OPENAI_DRAFT = paidDraft(Params, spec);

export const artPixelOpenai = defineJob({
  type: `bead_bus2.${PIXEL_OPENAI.key}`,
  title: PIXEL_OPENAI.title,
  description:
    "整张出图：按种子抽卡（主体、取景、互动、场景、配色），要 gpt-image 一张图画完主体与场景，提示词锁定预设网格；还原只裁不缩，合并到颜色上限；共用评估器评估、共用选择器挑选后落成画作。付费（每张候选一张 low 图约 0.006 USD）",
  kind: "PRODUCTION",
  execution: "ORCHESTRATED",
  product: "artwork",
  max_items: 6,
  child_types: ["images.generate"],
  paid: true,
  errors: ["BEAD_BUS2_NO_CANDIDATE", "BEAD_BUS2_ARTWORK_NOT_ADMITTED"],
  params: Params,
  steps: [
    { key: "draw", title: "抽卡与提示词" },
    { key: "restore", title: "还原成网格" },
  ],
  timeout_ms: 600_000,
  run: (ctx, params) => runPaidChain(ctx, params as P, spec),
});
