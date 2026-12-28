import { choice, z } from "@erp4/sdk";
import { decodePng } from "@erp4/sdk/png";
import { hasPngTrace } from "@erp4/sdk/png/trace";
import { INLINE_BYTES, WORK_SIDE } from "../../../../shared/artwork/limits.ts";
import { ART_CELLS_MAX, ART_SIZES, IMPORT_COMPOSITION } from "../../../../shared/artwork/sizes.ts";
import { EMPTY_CELL, PALETTE } from "../../../../shared/core/palette.ts";

const coordinate = z
  .int()
  .min(0)
  .max(WORK_SIDE - 1);
export const frame = {
  size: choice(Object.fromEntries(ART_SIZES.map((s) => [s.key, s.title]))).meta({ title: "目标画幅" }),
  x: coordinate.meta({ title: "左边 X（从 0 起）" }),
  y: coordinate.meta({ title: "上边 Y（从 0 起）" }),
  composition: choice(IMPORT_COMPOSITION).default("PRESET").meta({ title: "构图" }),
  map: z
    .boolean()
    .default(false)
    .meta({ title: "映射到游戏色卡", description: "按格中心采样，半透明以 128 为界。关闭时只接受原格原色。" }),
  scale: z
    .int()
    .min(1)
    .max(Math.floor(WORK_SIDE / Math.min(...ART_SIZES.map((s) => Math.max(s.width, s.height)))))
    .default(1)
    .meta({ title: "每格原图像素边长", description: "大于 1 需开启映射。" }),
  edits: z
    .array(
      z.strictObject({
        x: coordinate,
        y: coordinate,
        color: choice({ ...Object.fromEntries(PALETTE.map((c) => [c.key, c.title])), [EMPTY_CELL]: "空格" }),
      }),
    )
    .min(1)
    .max(ART_CELLS_MAX)
    .optional()
    .meta({ title: "逐格修整", description: "合色后成图的零起点 x、y 和游戏色号 color，点号表示空格。每格至多一次。" }),
  limit: z
    .int()
    .min(1)
    .max(PALETTE.length)
    .optional()
    .meta({ title: "合色上限", description: "仅开启合色时填写，取值在画幅色数区间内。手工修整在合色之后。" }),
  merge: z.boolean().default(false).meta({ title: "合并近色和超限颜色" }),
};
export const imageParam = z
  .base64()
  .min(4)
  .max(Math.ceil(INLINE_BYTES / 3) * 4)
  .refine((v) => Buffer.byteLength(v, "base64") <= INLINE_BYTES, "图片超过 512 KiB")
  .meta({
    title: "外部原图 PNG",
    contentEncoding: "base64",
    contentMediaType: "image/png",
    description: "至多 512 KiB，保留完整母版，勿用放大预览图。",
  });
export function readImage(bytes: Uint8Array) {
  try {
    const image = decodePng(bytes, { max_dimension: WORK_SIDE });
    if (hasPngTrace(bytes)) return "带来源记录的成品请走「导入关卡画作」核对记录，再引用已采用的关卡画作取景";
    return image;
  } catch (e) {
    if (e instanceof Error) return `无法读取 PNG：${e.message}`;
    throw e;
  }
}
