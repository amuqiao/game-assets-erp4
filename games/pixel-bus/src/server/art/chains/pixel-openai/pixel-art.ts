// 整张出图「OpenAI 像素画」（B2-0017 §4）：一个种子一张图。按卡写的设计（主体与背景）要 gpt-image 一张图画完主体与
// 场景，提示词（模板 `images.whole`）锁定预设网格；按实测格距裁切或双密度合读（`grid.ts`），合并到颜色上限；共用评估器评估，合格即落成
// 画作。多张用批量（`batch.ts`）。付费。

import { PICTURE_LOSS } from "../../preferences.ts";
import { processArtwork } from "../../processing.ts";
import { ART_CRAFT_SIZES } from "../../sizes.ts";
import type { ChainInfo } from "../kit.ts";
import { GRID_NOTE_COLUMNS } from "./grid.ts";
import { ARTWORK_LANDING, definePaidChain, PAID_SHAPE, type PaidChainSpec, type PaidCommon } from "./orchestrate.ts";

export const PIXEL_OPENAI: ChainInfo = {
  key: "art_pixel_openai",
  title: "AI 整图生成",
  version: 38,
  source_kind: "generated",
};

/** 整张出图支持所有登记画幅，小画幅按主体留空生产。 */
export const PIXEL_OPENAI_SIZES = ART_CRAFT_SIZES.art_pixel_openai;

type P = PaidCommon;

const spec: PaidChainSpec<P> = {
  chain: PIXEL_OPENAI,
  description: "17×18 生成透明单主体，其余画幅一次生成主体和场景，按所选尺寸还原为关卡画作。",
  shape: PAID_SHAPE,
  sizes: PIXEL_OPENAI_SIZES,
  landing: ARTWORK_LANDING,
  preference: PICTURE_LOSS.id,
  what: "画作",
  image: "whole",
  restore(image, size, _params, drafted) {
    return processArtwork("erp4", image, size, drafted.colors);
  },
  noteColumns: GRID_NOTE_COLUMNS,
};

/** 单张 Job、批量 Job 与抽卡预览（`definePaidChain`）。 */
export const PIXEL_OPENAI_CHAIN = definePaidChain(spec);
export const artPixelOpenai = PIXEL_OPENAI_CHAIN.job;
