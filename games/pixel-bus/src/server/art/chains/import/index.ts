// 只接收已经绘制完成的原生网格。普通原图应先登记为画作。

import { choice, defineJob, type GameContext, z } from "@erp4/sdk";
import { decodePng, PngError, type RgbaImage } from "@erp4/sdk/png";
import { hasPngTrace } from "@erp4/sdk/png/trace";
import { EMPTY_CELL } from "../../../../shared/core/palette.ts";
import { JOB_NAMESPACE } from "../../../../shared/game.ts";
import { creativeRef } from "../../../card/params.ts";
import { processArtwork } from "../../processing.ts";
import { step } from "../../report-parts.ts";
import { ART_CRAFT_SIZES, type ArtSize, IMPORT_COMPOSITION, resolveArtSize } from "../../sizes.ts";
import { type ChainCandidate, type ChainInfo, finishSingle, singleParams } from "../kit.ts";

export const IMPORT: ChainInfo = {
  key: "art_import",
  title: "导入原生网格",
  version: 8,
  source_kind: "imported",
};

/** 原图上限（PNG 字节）；base64 后约 700 KB，在接口的请求体上限之内。 */
export const IMPORT_PNG_MAX = 512 * 1024;
const BASE64_MAX = Math.ceil(IMPORT_PNG_MAX / 3) * 4;

const Params = singleParams(
  {
    usage: choice({ candidate: "待审核画作", reference: "竞品参考（仅供对照）" }).default("candidate").meta({
      title: "导入用途",
      description: "竞品参考仅用于校准和对照，导入后不能采用或出关。",
    }),
    creative_card: creativeRef,
    composition: choice(IMPORT_COMPOSITION).default("PRESET").meta({ title: "构图", description: "选择留空或铺满。" }),
    image: z
      .string()
      .min(1)
      .max(BASE64_MAX)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/)
      .meta({
        title: "原生网格",
        description: `选择 PNG 图片（至多 ${IMPORT_PNG_MAX / 1024} KB）`,
        contentEncoding: "base64",
        contentMediaType: "image/png",
      }),
    title: z.string().min(1).max(40).meta({ title: "名称", description: "画作名" }),
    source: z.string().min(1).max(30000).meta({ title: "来源与授权", description: "原图从哪来、能怎么用（写进报告）" }),
  },
  ART_CRAFT_SIZES.art_import,
);
type P = z.output<typeof Params>;

function readImport(bytes: Uint8Array, size: ArtSize): ChainCandidate | string {
  if (bytes.length > IMPORT_PNG_MAX) return "原图超过 512 KB";
  let image: RgbaImage;
  try {
    image = decodePng(bytes);
  } catch (error) {
    if (error instanceof PngError) return `原图不是可读的 PNG（${error.code}）：${error.message}`;
    throw error;
  }
  try {
    if (hasPngTrace(bytes)) return "带来源的文件请使用导入拼豆成品";
  } catch (error) {
    return error instanceof Error ? error.message : "无效的来源记录";
  }
  const result = processArtwork("native", image, size, size.colors.max);
  return result.ok ? result.candidate : result.problem;
}

export const artImport = defineJob({
  type: `${JOB_NAMESPACE}.${IMPORT.key}`,
  title: IMPORT.title,
  description: "仅验收一格一像素的游戏色卡 PNG。插画请先导入画作，拼豆成品请用带来源导入。",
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
    const made = readImport(bytes, size);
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
        step("导入", `${p.usage === "reference" ? "竞品参考，仅供对照" : "待审核画作"}；${candidate.detail}`, [
          { kind: "LIST", title: "来源与授权", entries: p.source.split("\n") },
        ]),
      ],
    });
  },
});
