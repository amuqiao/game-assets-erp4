// 整张出图「OpenAI 像素画」（B2-0017 §4）：一个种子一张图。按卡写的故事（主体与背景）要 gpt-image 一张图画完主体与
// 场景，提示词（模板 `images.whole`）锁定预设网格；按实测格距裁切或双密度合读（`grid.ts`），合并到颜色上限；共用评估器评估，合格即落成
// 画作。多张用批量（`batch.ts`）。导入链路也用这里的按已知格数还原（`restorePixelArt`）。付费。
import type { RgbaImage } from "@erp4/sdk/png";
import { PICTURE_LOSS } from "../../preferences.ts";
import type { ArtSize } from "../../sizes.ts";
import { CHAIN_SIZES, type ChainInfo } from "../kit.ts";
import { GRID_NOTE_COLUMNS, gridNotes, restoredDetail, restoreOnGrid } from "./grid.ts";
import { ARTWORK_LANDING, definePaidChain, PAID_SHAPE, type PaidChainSpec, type PaidCommon } from "./orchestrate.ts";
import { sceneLabels, tidy } from "./pixel.ts";
import { aspectCrop, cellAgreement, restoreGrid, trimBorders } from "./restore.ts";

export const PIXEL_OPENAI: ChainInfo = {
  key: "art_pixel_openai",
  title: "OpenAI 像素画",
  version: 17,
  source_kind: "generated",
};

/** 整张出图支持的尺寸（链路共用的四档）。 */
export const PIXEL_OPENAI_SIZES = CHAIN_SIZES;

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
  description:
    "整张出图（单张）：一个种子一张图。按种子抽卡、文本模型把卡上的词写成小故事，要 gpt-image 一张图画完主体与场景，提示词锁定预设网格；按实测格距裁切或双密度合读，合并到颜色上限；共用评估器评估，合格即落成画作。多张用批量。付费（一张 low 图约 0.006 USD）",
  shape: PAID_SHAPE,
  sizes: PIXEL_OPENAI_SIZES,
  landing: ARTWORK_LANDING,
  preference: PICTURE_LOSS.id,
  what: "画作",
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
        detail: restoredDetail(r, size),
      },
      notes: gridNotes(r),
    };
  },
  noteColumns: GRID_NOTE_COLUMNS,
};

/** 单张 Job、批量 Job 与抽卡预览（`definePaidChain`）。 */
export const PIXEL_OPENAI_CHAIN = definePaidChain(spec);
export const artPixelOpenai = PIXEL_OPENAI_CHAIN.job;
