// 三个原图实验只共用取证、色板映射与准入。上游算法由 Job 身份确定，不能在请求中传入脚本。
import { defineJob, evidenceRef, itemRef, z } from "@erp4/sdk";
import { decodePng, PngError, type RgbaImage } from "@erp4/sdk/png";
import { JOB_NAMESPACE } from "../../../../shared/game.ts";
import { ART_TITLE_MAX } from "../../../job-schemas.ts";
import { processArtwork } from "../../processing.ts";
import { step } from "../../report-parts.ts";
import { artSizeByKey, LAB_SIZES } from "../../sizes.ts";
import { type ChainInfo, finishSingle, sizeParam } from "../kit.ts";
import { type Original, runOriginal } from "./original.ts";

const size = artSizeByKey(LAB_SIZES[0]);
const params = z
  .strictObject({
    size: sizeParam(LAB_SIZES),
    name: z.string().trim().min(1).max(ART_TITLE_MAX).meta({ title: "画作名称" }),
    original: itemRef("reference_image")
      .min(1)
      .optional()
      .meta({ title: "转换原图", description: "选择已导入的自有 PNG。与原图证据二选一，不调用模型。" }),
    evidence: evidenceRef().optional().meta({
      title: "原图证据",
      description: "选择一张已有原图，按已知的 38×52 格数转换，不调用生图模型。",
      "x-parameter-role": "REPLAY_EVIDENCE",
    }),
    colors: z.int().min(size.colors.min).max(size.colors.max).default(16).meta({
      title: "颜色上限",
      description: "先映射游戏调色板，再合并相近颜色，最终仍须通过统一画作准入。",
    }),
  })
  .superRefine((p, c) => {
    if ((p.original === undefined) === (p.evidence === undefined))
      c.addIssue({ code: "custom", path: ["original"], message: "请选择转换原图或填写原图证据，二选一" });
  });

function conversion(key: string, title: string, description: string, method?: Original) {
  const info: ChainInfo = { key, title, version: 1, source_kind: "imported" };
  const job = defineJob({
    type: `${JOB_NAMESPACE}.${info.key}`,
    title: info.title,
    description,
    kind: "PRODUCTION",
    execution: "LEAF",
    product: "artwork",
    max_items: 1,
    inputs: ["original"],
    params,
    examples: [
      {
        title: "转换已有原图",
        params: { name: "原图实验", evidence: "00000000-0000-4000-8000-000000000001" },
      },
    ],
    errors: ["PIXEL_BUS_ARTWORK_NOT_ADMITTED"],
    timeout_ms: 120_000,
    async execute(ctx, p) {
      const source = p.evidence === undefined ? await ctx.readInput("original") : await ctx.readEvidence(p.evidence);
      let image: RgbaImage;
      try {
        image = decodePng(source.content);
      } catch (error) {
        if (!(error instanceof PngError)) throw error;
        return ctx.fail("PIXEL_BUS_ARTWORK_NOT_ADMITTED", `原图无法读取：${error.code}`);
      }
      const originalSize = `${image.width}×${image.height}`;
      let detail = "固定目标格数，不使用生图模型或自动猜测网格数量";
      if (method) {
        try {
          const result = await runOriginal(method, image, size);
          image = result.cells;
          detail = result.detail;
        } catch (error) {
          if (!(error instanceof Error)) throw error;
          return ctx.fail("PIXEL_BUS_ARTWORK_NOT_ADMITTED", `${title} 处理失败：${error.message.slice(0, 480)}`);
        }
      }
      // 原版算法只交付严格目标大小的格图，pixel_art 此时只做逐格色板映射与合色。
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
            step("原图转换", description, [
              p.evidence === undefined
                ? { kind: "LIST", title: "转换原图", entries: [`原件 ${p.original}`] }
                : {
                    kind: "IMAGES",
                    title: "转换前原图",
                    images: [{ label: "原图证据", source: { kind: "EVIDENCE", evidence_id: p.evidence } }],
                  },
              {
                kind: "LIST",
                title: "转换依据",
                entries: [
                  `原图 ${originalSize}，目标 ${size.title}，颜色上限 ${p.colors}`,
                  detail,
                  result.candidate.detail,
                ],
              },
            ]),
          ],
        },
      );
    },
  });

  return { info, job };
}
export const labConvert = conversion(
  "art_lab_convert",
  "实验 · 原图固定网格转换",
  "按已知的 38×52 格数取格内主色，合并到指定色数，统一评估并生成待审核画作。",
);
export const labPerfect = conversion(
  "art_lab_perfect",
  "实验 · PerfectPixel 网格还原",
  "用原版 PerfectPixel 修正格线并取众数。需要实验室 Python 工具与不透明原图，格数不符直接拒收。",
  "perfect",
);
export const labPixelOE = conversion(
  "art_lab_pixeloe",
  "实验 · PixelOE 轮廓缩小",
  "用原版 PixelOE 扩张轮廓并降采样。需要实验室 Python 工具与不透明原图，不使用模型。",
  "pixeloe",
);
