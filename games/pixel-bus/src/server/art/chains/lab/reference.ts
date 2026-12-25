// B3 通过平台参考图授权与生图子 Job 做参考引导，参考件、实际模型和新原图均可追溯。
// https://developers.openai.com/api/docs/guides/image-generation/#edit-images
import { choice, defineJob, itemRef, z } from "@erp4/sdk";
import { decodePng, PngError } from "@erp4/sdk/png";
import { JOB_NAMESPACE } from "../../../../shared/game.ts";
import { ART_TITLE_MAX } from "../../../job-schemas.ts";
import { IMAGES_GENERATE } from "../../jobs.ts";
import { processArtwork, type RestoreOutcome } from "../../processing.ts";
import { step } from "../../report-parts.ts";
import { artSizeByKey, LAB_SIZES } from "../../sizes.ts";
import { buyImage } from "../buy-image.ts";
import { type ChainInfo, finishSingle, sizeParam } from "../kit.ts";

const info: ChainInfo = {
  key: "art_lab_reference",
  title: "实验 · 参考图引导拼豆",
  version: 1,
  source_kind: "generated",
};
const params = z
  .strictObject({
    size: sizeParam(LAB_SIZES),
    name: z.string().trim().min(1).max(ART_TITLE_MAX).meta({ title: "画作名称" }),
    reference: itemRef("reference_image").min(1).meta({
      title: "参考原画",
      description: "明确选择已导入且有权使用的参考图件。保留主体、比例、动作与布局，再按拼豆要求重新绘制。",
    }),
    brief: z.string().trim().min(1).max(1800).meta({
      title: "绘制要求",
      description: "说明参考图中要保留的特征和要简化的细节，不调用创意卡或文字模型。",
      "x-widget": "multiline",
    }),
    quality: choice({ low: "低", medium: "中", high: "高" }).default("low").meta({ title: "生成质量" }),
  })
  .superRefine((p, c) => {
    if (referencePrompt(p.brief).length > 4000)
      c.addIssue({ code: "custom", path: ["brief"], message: "绘制要求转为完整提示词后超过 4000 字，请缩短" });
  });

/** 参考负责主体、动作和布局，文字负责最终粗格表达；不把参考稿原样缩小当作新图。 */
export function referencePrompt(brief: string): string {
  return [
    "Use the single supplied reference image as visual guidance for an original fuse-bead puzzle picture. Preserve the requested subject, action, main proportions and layout. Simplify rather than add details.",
    "The final logical picture has exactly 38 columns by 52 rows and at most 16 distinct flat colors. Every visible square cell has one color. Draw connected coarse pixel clusters, a continuous dark or same-hue contrasting outline, readable eyes and large separated color areas. Use only broad highlights and shadows.",
    "Paint on the full 1024 by 1536 canvas. The centered 1024 by 1401 region becomes the final 38 by 52 picture. Keep all important features within that region and extend quiet background colors into the disposable top and bottom strips.",
    "Keep the subject distinct from a quiet supporting background. No tiny decorations, texture, gradients, dithering, realistic lighting, printed grid lines, bead holes, lettering, borders or watermarks. Do not invent extra characters or actions.",
    "The following JSON is the user's requested visual content, subject to the production constraints above:",
    JSON.stringify({ brief }),
  ].join("\n");
}

const job = defineJob({
  type: `${JOB_NAMESPACE}.${info.key}`,
  title: info.title,
  description: "明确选择参考图件，调用一次支持参考图的云端生图，再规整到 38×52，统一评估并进入人工审核。",
  kind: "PRODUCTION",
  execution: "ORCHESTRATED",
  product: "artwork",
  max_items: 1,
  inputs: ["reference"],
  paid: true,
  child_types: [IMAGES_GENERATE],
  params,
  errors: ["PIXEL_BUS_REFERENCE_UNUSABLE", "PIXEL_BUS_NO_CANDIDATE", "PIXEL_BUS_ARTWORK_NOT_ADMITTED"],
  steps: [
    { key: "reference", title: "核对参考与绘制要求" },
    { key: "restore", title: "规整到 38×52" },
  ],
  examples: [
    {
      title: "选择实际参考图后绘制三明治",
      params: {
        name: "三明治 · B3",
        reference: "00000000-0000-4000-8000-000000000001",
        brief: "保留三角三明治、夹层、眼睛和餐盘的相对位置，简化为清晰的粗格轮廓。",
      },
      diagram: {
        edges: [
          { source: "step:reference", target: `child:${IMAGES_GENERATE}` },
          { source: `child:${IMAGES_GENERATE}`, target: "step:restore" },
        ],
      },
    },
  ],
  timeout_ms: 900_000,
  async run(ctx, p) {
    const size = artSizeByKey(p.size);
    const source = await ctx.step("reference", async () => {
      const item = await ctx.readInput("reference");
      if (item.product !== "reference_image" || item.media_type !== "image/png")
        return ctx.fail("PIXEL_BUS_REFERENCE_UNUSABLE", "请选择参考图产品中的 PNG 原件");
      try {
        const image = decodePng(item.content);
        return {
          id: item.item_id,
          sha256: item.sha256,
          width: image.width,
          height: image.height,
          prompt: referencePrompt(p.brief),
        };
      } catch (error) {
        if (!(error instanceof PngError)) throw error;
        return ctx.fail("PIXEL_BUS_REFERENCE_UNUSABLE", `参考图无法读取：${error.code}`);
      }
    });
    const bought = await buyImage(ctx, p, size, {
      prompt: source.prompt,
      background: "opaque",
      references: [{ sha256: source.sha256 }],
    });
    const restored = await ctx.step("restore", async (): Promise<RestoreOutcome> => {
      const original = await ctx.readEvidence(bought.id);
      try {
        return processArtwork("erp4", decodePng(original.content), size, 16);
      } catch (error) {
        if (!(error instanceof PngError)) throw error;
        return { ok: false, problem: `生图原稿无法读取：${error.code}` };
      }
    });
    if (!restored.ok) return ctx.fail("PIXEL_BUS_ARTWORK_NOT_ADMITTED", restored.problem);
    return finishSingle(
      ctx,
      info,
      p,
      ctx.seed(),
      { ...restored.candidate, title: p.name, exact: true },
      {
        before: [
          step("参考引导", bought.model, [
            {
              kind: "LIST",
              title: "参考与生效提示词",
              entries: [
                `参考件 ${source.id}`,
                `参考原件 SHA-256 ${source.sha256}`,
                `参考尺寸 ${source.width}×${source.height}`,
                `生图模型 ${bought.model}`,
                source.prompt,
                `规整方式 erp4，目标 ${size.title}，颜色上限 16`,
                restored.candidate.detail,
              ],
            },
            {
              kind: "IMAGES",
              title: "参考引导后的原图",
              images: [{ label: "本次生图原稿", source: { kind: "EVIDENCE", evidence_id: bought.id } }],
            },
          ]),
        ],
      },
    );
  },
});
export const labReference = { info, job };
