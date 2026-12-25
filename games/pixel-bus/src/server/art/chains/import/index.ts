// 外部画作导入（B2-0005 §1「外部画作导入」、R23）：把一张外部原图（人工绘制、开放授权素材、竞品画作作校准用）走画作阶段
// 同一套规整——还原成预设尺寸的格子、映射到调色板、合并到颜色上限与同图色差——再过共用评估器的准入，落成来源为「外部
// 导入」的画作件。标准网格只做逐格验收。其他原图分三种：
// - 一格一像素（宽高正好是预设尺寸）：逐像素取最近的调色板色，透明为空格；
// - 放大过的像素画（任意大小）：同 OpenAI 像素画的还原（按已知格数找格界、每格取众数）；
// - 插画或照片（`kind = illustration`，须不透明）：保轮廓的像素化（`pixelize.ts`：PixelOE 轮廓扩张 + 对比度感知降采样，
//   叠回 1 珠描边），居中取景。
// 五个预设尺寸都可导入（17×18 留空，可有空格）。工作台和 CLI 通过同一参数传入 base64 PNG（≤ 512 KB）。免费、确定。

import { choice, defineJob, type GameContext, z } from "@erp4/sdk";
import { decodePng, PngError, type RgbaImage } from "@erp4/sdk/png";
import { EMPTY_CELL } from "../../../../shared/core/palette.ts";
import { JOB_NAMESPACE } from "../../../../shared/game.ts";
import { creativeRef } from "../../../card/params.ts";
import { processArtwork } from "../../processing.ts";
import { step } from "../../report-parts.ts";
import { ART_CRAFT_SIZES, ART_SIZES, type ArtSize, IMPORT_COMPOSITION, resolveArtSize } from "../../sizes.ts";
import { type ChainCandidate, type ChainInfo, finishSingle, singleParams } from "../kit.ts";

export const IMPORT: ChainInfo = {
  key: "art_import",
  title: "导入外部画作",
  version: 7,
  source_kind: "imported",
};

/** 原图上限（PNG 字节）；base64 后约 700 KB，在接口的请求体上限之内。 */
export const IMPORT_PNG_MAX = 512 * 1024;
const BASE64_MAX = Math.ceil(IMPORT_PNG_MAX / 3) * 4;

const KINDS = {
  native: "标准网格：保留原格和调色板，不缩放或合色",
  pixel_art: "像素画：一格一像素或放大过的像素画，按格还原",
  illustration: "插画或照片：保轮廓的像素化（不透明）",
} as const;

const Params = singleParams(
  {
    usage: choice({ candidate: "待审核画作", reference: "竞品参考（仅供对照）" }).default("candidate").meta({
      title: "导入用途",
      description: "竞品参考仅用于校准和对照，导入后不能采用或出关。",
    }),
    creative_card: creativeRef,
    composition: choice(IMPORT_COMPOSITION)
      .default("PRESET")
      .meta({ title: "构图", description: "像素画可选留空或铺满。插画和照片的原图必须不透明。" }),
    image: z
      .string()
      .min(1)
      .max(BASE64_MAX)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/)
      .meta({
        title: "原图",
        description: `选择 PNG 图片（至多 ${IMPORT_PNG_MAX / 1024} KB）`,
        contentEncoding: "base64",
        contentMediaType: "image/png",
      }),
    kind: choice(KINDS)
      .default("pixel_art")
      .meta({ title: "原图类型", description: "标准网格只验收原格，像素画按格还原，插画或照片保留轮廓缩成格子" }),
    title: z.string().min(1).max(40).meta({ title: "名称", description: "画作名" }),
    source: z.string().min(1).max(30000).meta({ title: "来源与授权", description: "原图从哪来、能怎么用（写进报告）" }),
    colors: z
      .int()
      .min(Math.min(...ART_SIZES.map((s) => s.colors.min)))
      .max(Math.max(...ART_SIZES.map((s) => s.colors.max)))
      .optional()
      .meta({ title: "颜色上限", description: "合并到至多几色；不填取预设尺寸的上限" }),
  },
  ART_CRAFT_SIZES.art_import,
).superRefine((params, ctx) => {
  const size = resolveArtSize(params.size, params.composition);
  if (params.kind === "native" && params.colors !== undefined)
    ctx.addIssue({ code: "custom", path: ["colors"], message: "标准网格不进行合色，请留空颜色上限" });
  if (params.colors !== undefined && (params.colors < size.colors.min || params.colors > size.colors.max))
    ctx.addIssue({
      code: "custom",
      path: ["colors"],
      message: `颜色上限须在 ${size.title} 的 ${size.colors.min}–${size.colors.max} 色范围内`,
    });
});
type P = z.output<typeof Params>;

function readImport(bytes: Uint8Array, size: ArtSize, kind: P["kind"], colors: number): ChainCandidate | string {
  if (bytes.length > IMPORT_PNG_MAX) return "原图超过 512 KB";
  let image: RgbaImage;
  try {
    image = decodePng(bytes);
  } catch (error) {
    if (error instanceof PngError) return `原图不是可读的 PNG（${error.code}）：${error.message}`;
    throw error;
  }
  const result = processArtwork(kind, image, size, colors);
  return result.ok ? result.candidate : result.problem;
}

export const artImport = defineJob({
  type: `${JOB_NAMESPACE}.${IMPORT.key}`,
  title: IMPORT.title,
  description: "上传像素画、插画或照片，转换为关卡画作，并记录来源与授权。",
  kind: "PRODUCTION",
  execution: "LEAF",
  product: "artwork",
  inputs: ["creative_card"],
  max_items: 1,
  errors: ["PIXEL_BUS_ARTWORK_NOT_ADMITTED"],
  params: Params,
  timeout_ms: 60_000,
  execute: async (ctx: GameContext<P>, p: P) => {
    const seed = p.seed ?? ctx.seed();
    const size = resolveArtSize(p.size, p.composition);
    const bytes = Uint8Array.from(Buffer.from(p.image, "base64"));
    const made = readImport(bytes, size, p.kind, p.colors ?? size.colors.max);
    if (typeof made === "string") return ctx.fail("PIXEL_BUS_ARTWORK_NOT_ADMITTED", made);
    const candidate = {
      ...made,
      title: p.title,
      ...(p.usage === "reference" ? { reference_only: true as const } : {}),
    };
    // 评估器要至少一颗珠子才能量画面；整张透明的原图在这里就拒收。
    if (candidate.grid.rows.every((row) => row.replaceAll(EMPTY_CELL, "") === ""))
      return ctx.fail("PIXEL_BUS_ARTWORK_NOT_ADMITTED", "原图还原后没有一颗珠子（整张透明）");
    return finishSingle(ctx, IMPORT, p, seed, candidate, {
      before: [
        step(
          "导入",
          `${p.usage === "reference" ? "竞品参考，仅供对照" : "待审核画作"}；${KINDS[p.kind].split("：")[0]}；${candidate.detail}`,
          [{ kind: "LIST", title: "来源与授权", entries: p.source.split("\n") }],
        ),
      ],
    });
  },
});
