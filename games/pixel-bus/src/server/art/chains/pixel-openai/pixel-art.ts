// 整张出图「OpenAI 像素画」（B2-0017 §4）：一个种子一张图。按卡写的设计（主体与背景）要 gpt-image 一张图画完主体与
// 场景，提示词（模板 `images.whole`）锁定预设网格；按实测格距裁切或双密度合读（`grid.ts`），合并到颜色上限；共用评估器评估，合格即落成
// 画作。多张用批量（`batch.ts`）。导入链路也用这里的按已知格数还原（`restorePixelArt`）。付费。
import type { RgbaImage } from "@erp4/sdk/png";
import { PICTURE_LOSS } from "../../preferences.ts";
import { ART_CRAFT_SIZES, type ArtSize } from "../../sizes.ts";
import type { ChainInfo } from "../kit.ts";
import { GRID_NOTE_COLUMNS, gridNotes, restoredDetail, restoreOnGrid } from "./grid.ts";
import { ARTWORK_LANDING, definePaidChain, PAID_SHAPE, type PaidChainSpec, type PaidCommon } from "./orchestrate.ts";
import { sceneLabels, spriteLabels, tidy } from "./pixel.ts";
import { aspectCrop, cellAgreement, restoreGrid, trimBorders } from "./restore.ts";

export const PIXEL_OPENAI: ChainInfo = {
  key: "art_pixel_openai",
  title: "AI 整图生成",
  version: 37,
  source_kind: "generated",
};

/** 整张出图支持所有登记画幅，小画幅按主体留空生产。 */
export const PIXEL_OPENAI_SIZES = ART_CRAFT_SIZES.art_pixel_openai;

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

/** 正式生产和离线回放共享取景、测距、规整与拒收规则。 */
export function restoreWholeImage(image: RgbaImage, size: ArtSize, colors: number) {
  const subject = size.composition === "SUBJECT" ? spriteLabels(image) : null;
  if (subject && !subject.ok) return subject;
  const frame = aspectCrop(
    subject ? { x: 0, y: 0, w: image.width, h: image.height } : trimBorders(image),
    size.width,
    size.height,
  );
  return restoreOnGrid(
    image,
    subject ? subject.labels : sceneLabels(image),
    frame,
    subject ? subject.box : frame,
    size,
    colors,
    "whole",
  );
}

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
    const r = restoreWholeImage(image, size, drafted.colors);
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
