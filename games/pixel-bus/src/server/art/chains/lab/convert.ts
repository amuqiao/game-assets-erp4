// 原图按已知目标格数映射，取格内主色并合色。只借鉴固定网格、限色的公开流程，无第三方源码或运行时依赖。
// https://github.com/kuizuo/pin-dou
// https://github.com/Light-Yjl/PinDou-Editor
import { defineJob, evidenceRef, z } from "@erp4/sdk";
import { decodePng, PngError, type RgbaImage } from "@erp4/sdk/png";
import { JOB_NAMESPACE } from "../../../../shared/game.ts";
import { ART_TITLE_MAX } from "../../../job-schemas.ts";
import { processArtwork } from "../../processing.ts";
import { step } from "../../report-parts.ts";
import { artSizeByKey, LAB_SIZES } from "../../sizes.ts";
import { type ChainInfo, finishSingle, sizeParam } from "../kit.ts";

const info: ChainInfo = {
  key: "art_lab_convert",
  title: "实验 · 原图固定网格转换",
  version: 1,
  source_kind: "imported",
};
const size = artSizeByKey(LAB_SIZES[0]);
const params = z.strictObject({
  size: sizeParam(LAB_SIZES),
  name: z.string().trim().min(1).max(ART_TITLE_MAX).meta({ title: "画作名称" }),
  evidence: evidenceRef().meta({
    title: "原图证据",
    description: "选择一张已有原图，按已知的 38×52 格数转换，不调用生图模型。",
    "x-parameter-role": "REPLAY_EVIDENCE",
  }),
  colors: z.int().min(size.colors.min).max(size.colors.max).default(16).meta({
    title: "颜色上限",
    description: "先映射游戏调色板，再合并相近颜色，最终仍须通过统一画作准入。",
  }),
});

const job = defineJob({
  type: `${JOB_NAMESPACE}.${info.key}`,
  title: info.title,
  description: "按已知的 38×52 格数取格内主色，合并到指定色数，统一评估并生成待审核画作。",
  kind: "PRODUCTION",
  execution: "LEAF",
  product: "artwork",
  max_items: 1,
  params,
  examples: [
    {
      title: "转换已有原图",
      params: { name: "原图固定网格转换", evidence: "00000000-0000-4000-8000-000000000001" },
    },
  ],
  errors: ["PIXEL_BUS_ARTWORK_NOT_ADMITTED"],
  timeout_ms: 120_000,
  async execute(ctx, p) {
    const source = await ctx.readEvidence(p.evidence);
    let image: RgbaImage;
    try {
      image = decodePng(source.content);
    } catch (error) {
      if (!(error instanceof PngError)) throw error;
      return ctx.fail("PIXEL_BUS_ARTWORK_NOT_ADMITTED", `原图无法读取：${error.code}`);
    }
    // pixel_art 固定目标格数。整数倍原格逐块核验，其余输入按已知格数拟合格界、格内投票，再执行共用合色。
    const result = processArtwork("pixel_art", image, size, p.colors);
    if (!result.ok) return ctx.fail("PIXEL_BUS_ARTWORK_NOT_ADMITTED", result.problem);
    return finishSingle(
      ctx,
      info,
      p,
      ctx.seed(),
      { ...result.candidate, exact: true, title: p.name },
      {
        before: [
          step("原图转换", "固定 38×52 格数，映射游戏调色板并合色", [
            {
              kind: "IMAGES",
              title: "转换前原图",
              images: [{ label: "原图证据", source: { kind: "EVIDENCE", evidence_id: p.evidence } }],
            },
            {
              kind: "LIST",
              title: "转换依据",
              entries: [
                `原图 ${image.width}×${image.height}，目标 ${size.title}，颜色上限 ${p.colors}`,
                "固定目标格数，不使用生图模型或自动猜测网格数量",
                result.candidate.detail,
              ],
            },
          ]),
        ],
      },
    );
  },
});

export const labConvert = { info, job };
