import { defineJob, itemRef, type ReportBlock, z } from "@erp4/sdk";
import { JOB_NAMESPACE } from "../../shared/game.ts";
import { IMAGES_GENERATE } from "../art/jobs.ts";
import { decodeCreativeCard } from "../products/creative-card.ts";
import { generateOriginalImage, originalImageParams } from "./generate.ts";
import { REFERENCE_ROLE, specifiedProblems } from "./specified.ts";

export const SourceArtworkGenerateParams = z
  .strictObject({
    ...originalImageParams,
    prompt: z
      .string()
      .trim()
      .min(1)
      .max(1000)
      .optional()
      .meta({ title: "画面描述", description: "自由描述内容和画法。已有创意卡时可补充本次要求。" }),
    creative_card: itemRef("creative_card")
      .min(1)
      .optional()
      .meta({ title: "创意卡", description: "复用已策划的故事，保留来源，不重新调用文字模型" }),
    color_hint: z
      .int()
      .min(1)
      .max(256)
      .optional()
      .meta({ title: "推荐主要色数", description: "仅提示模型控制用色复杂度，原画不按精确色数或游戏色卡验收" }),
  })
  .superRefine((p, issue) => {
    if (p.prompt === undefined && p.creative_card === undefined)
      issue.addIssue({ code: "custom", path: ["prompt"], message: "请填写画面描述或选择创意卡" });
    for (const { path, message } of specifiedProblems(p, [REFERENCE_ROLE]))
      issue.addIssue({ code: "custom", path: [path], message });
  });

export const sourceArtworkGenerate = defineJob({
  type: `${JOB_NAMESPACE}.source_artwork_generate`,
  title: "AI 画作生成",
  description: "按描述或创意卡生成独立原画，可带画风和参考图。保留原件，用于后续取景、拼豆转换与人工挑选。",
  kind: "PRODUCTION",
  product: "source_artwork",
  execution: "ORCHESTRATED",
  max_items: 1,
  inputs: ["style", "creative_card", REFERENCE_ROLE.role],
  child_types: [IMAGES_GENERATE],
  paid: true,
  timeout_ms: 600_000,
  errors: ["PIXEL_BUS_NO_CANDIDATE", "PIXEL_BUS_REFERENCE_UNUSABLE"],
  params: SourceArtworkGenerateParams,
  examples: [
    {
      title: "柴犬放鸢原画",
      params: {
        name: "柴犬放鸢",
        prompt: "柴犬坐在草地上放红色风筝，主体轮廓清晰，保留完整动作和风筝，画面四周留出取景余量。",
        size: "1024x1536",
      },
    },
  ],
  async run(ctx, params) {
    const parts: string[] = [];
    const report: ReportBlock[] = [];
    if (params.creative_card !== undefined) {
      const card = await ctx.readInput("creative_card");
      const record = decodeCreativeCard(card.content);
      const { concept, action, props, environment, emotion } = record.concept;
      parts.push([concept, action, props, environment, emotion].filter(Boolean).join("\n"));
      if (record.ingredients.required.length)
        parts.push(`Required elements: ${record.ingredients.required.join(", ")}`);
      if (record.ingredients.excluded.length) parts.push(`Do not include: ${record.ingredients.excluded.join(", ")}`);
      report.push({ kind: "LIST", title: "创意卡", entries: [card.item_id, record.concept.summary_zh] });
    }
    if (params.prompt !== undefined) parts.push(params.prompt);
    if (params.color_hint !== undefined)
      parts.push(`Use approximately ${params.color_hint} main colors as an artistic guide.`);
    return generateOriginalImage(ctx, params, parts.join("\n\n"), report);
  },
});

export const sourceArtworkGenerateBatch = defineJob({
  type: `${JOB_NAMESPACE}.source_artwork_generate_batch`,
  title: "AI 画作生成（批量）",
  description: "按同一份创作要求生成多张独立原画，保留全部成功结果供人工比较和审核。",
  kind: "BATCH",
  entry_type: sourceArtworkGenerate.type,
  select: "ALL",
  paid: true,
  params: SourceArtworkGenerateParams.safeExtend({
    n: z.int().min(1).max(20).default(4).meta({ title: "生成数量", description: "每张分别调用生图模型并保存独立原画" }),
  }),
  examples: [
    {
      title: "比较两张柴犬原画",
      params: {
        name: "柴犬放鸢",
        prompt: "柴犬在草地上放风筝，轮廓清晰，保留完整风筝和卷尾。",
        size: "1024x1536",
        n: 2,
      },
    },
  ],
  plan({ n, ...params }) {
    return Array.from({ length: n }, () => ({ ...params }));
  },
});
