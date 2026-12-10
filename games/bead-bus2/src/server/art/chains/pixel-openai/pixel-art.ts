// 整张出图「OpenAI 像素画」（B2-0017 §4）：一个种子一张图。按卡写的故事（主体与背景）要 gpt-image 一张图画完主体与
// 场景，提示词（模板 `images.whole`）锁定预设网格；还原只裁不缩（`grid.ts`），合并到颜色上限；共用评估器评估，合格即落成
// 画作。多张用批量（`batch.ts`）。导入链路也用这里的按已知格数还原（`restorePixelArt`）。付费。
import { defineJob } from "@erp4/sdk";
import type { RgbaImage } from "@erp4/sdk/png";
import type { ArtSize } from "../../sizes.ts";
import { CHAIN_SIZES, type ChainInfo } from "../kit.ts";
import { GRID_NOTE_COLUMNS, gridNotes, restoreOnGrid } from "./grid.ts";
import { PAID_SHAPE, type PaidChainSpec, type PaidCommon, paidDraft, paidParams, runPaidChain } from "./orchestrate.ts";
import { sceneLabels, tidy } from "./pixel.ts";
import { aspectCrop, cellAgreement, restoreGrid, trimBorders } from "./restore.ts";

export const PIXEL_OPENAI: ChainInfo = {
  key: "art_pixel_openai",
  title: "OpenAI 像素画",
  version: 15,
  source_kind: "generated",
};

/** 整张出图支持的尺寸（链路共用的四档）。 */
export const PIXEL_OPENAI_SIZES = CHAIN_SIZES;

const Params = paidParams(PAID_SHAPE, PIXEL_OPENAI_SIZES);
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
  image: "whole",
  background: "opaque",
  promptColors: (params) => params.colors,
  restore(image, size, _params, drafted) {
    const frame = aspectCrop(trimBorders(image), size.width, size.height);
    const r = restoreOnGrid(image, sceneLabels(image), frame, frame, size, drafted.colors);
    if (!r.ok) return r;
    return {
      ok: true,
      candidate: {
        grid: r.grid,
        fidelity: r.fidelity,
        detail: `还原 ${r.cols}×${r.rows}，合并 ${r.merged} 色`,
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
    "整张出图（单张）：一个种子一张图。按种子抽卡、文本模型把卡上的词写成小故事，要 gpt-image 一张图画完主体与场景，提示词锁定预设网格；还原只裁不缩，合并到颜色上限；共用评估器评估，合格即落成画作。多张用批量。付费（一张 low 图约 0.006 USD）",
  kind: "PRODUCTION",
  execution: "ORCHESTRATED",
  product: "artwork",
  max_items: 1,
  child_types: ["texts.generate", "images.generate", "images.match"],
  paid: true,
  errors: [
    "BEAD_BUS2_NO_CANDIDATE",
    "BEAD_BUS2_ARTWORK_NOT_ADMITTED",
    "BEAD_BUS2_NO_WORDS",
    "BEAD_BUS2_WRITE_FAILED",
    "BEAD_BUS2_WRITE_INVALID",
  ],
  params: Params,
  steps: [
    { key: "draw", title: "抽卡" },
    { key: "prompt", title: "拼提示词" },
    { key: "restore", title: "还原成网格" },
  ],
  timeout_ms: 900_000,
  run: (ctx, params) => runPaidChain(ctx, params as P, spec),
});
