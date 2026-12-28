// 画作只生产原图。拼豆规整、关卡尺寸与关卡准入由后续加工负责。
import { choice, defineJob, evidenceRef, type InputItem, itemRef, REPORT_MEDIA_TYPE, z } from "@erp4/sdk";
import { WORK_SIDE } from "../../shared/artwork/limits.ts";
import { JOB_NAMESPACE } from "../../shared/game.ts";
import { IMAGES_GENERATE } from "../art/jobs.ts";
import { contentUsage } from "../content-usage.ts";
import { generateOriginalImage, originalImageParams } from "../style/generate.ts";
import { REFERENCE_ROLE, specifiedProblems } from "../style/specified.ts";
import { USAGES } from "../usage.ts";

const name = z.string().trim().min(1).max(60).meta({ title: "名称" });
const usage = choice(USAGES).meta({ title: "用途", description: "独立于审核状态；正式制作、实验或竞品对照" });

export const SourceArtworkGenerateParams = z
  .strictObject({
    ...originalImageParams,
    name,
    usage,
    prompt: z.string().min(1).max(4000).meta({
      title: "提示词",
      description: "原样发送画面描述。只有显式选择画风或参考图时附加相应指导，不注入关卡尺寸、色卡或颜色数",
    }),
    size: z
      .string()
      .regex(/^[1-9]\d*x[1-9]\d*$/)
      .refine((value) => value.split("x").every((part) => Number(part) <= WORK_SIDE), "尺寸超过工作图上限")
      .default("1024x1536")
      .meta({ title: "原图尺寸", description: "模型支持的 WIDTHxHEIGHT，如 832x1056、1024x1536；与关卡格数无关" }),
    creative_card: itemRef("creative_card").optional().meta({
      title: "创意卡",
      description: "记录创作依据；画面由本次填写的提示词决定，不自动改写提示词",
    }),
  })
  .superRefine((params, issue) => {
    for (const { path, message } of specifiedProblems(params, [REFERENCE_ROLE]))
      issue.addIssue({ code: "custom", path: [path], message });
  });

export const sourceArtworkGenerate = defineJob({
  type: `${JOB_NAMESPACE}.source_artwork_generate`,
  title: "AI 自由生图",
  description: "按自定义提示词生成原始画作并独立入库，保留原尺寸、原颜色与生图记录。",
  kind: "PRODUCTION",
  product: "source_artwork",
  max_items: 1,
  execution: "ORCHESTRATED",
  inputs: ["style", "creative_card", REFERENCE_ROLE.role],
  child_types: [IMAGES_GENERATE],
  paid: true,
  errors: ["PIXEL_BUS_NO_CANDIDATE", "PIXEL_BUS_REFERENCE_UNUSABLE", "PIXEL_BUS_USAGE_NOT_ALLOWED"],
  params: SourceArtworkGenerateParams,
  examples: [
    {
      title: "自由创作原画",
      params: { name: "海湾冰淇淋", prompt: "海湾边的冰淇淋小店，柔和明快的插画", usage: "experiment" },
    },
  ],
  timeout_ms: 600_000,
  async run(ctx, params) {
    const inputs: InputItem[] = [];
    const style = await ctx.readOptionalInput("style");
    if (style !== null) inputs.push(style);
    for (const role of ["style.references", REFERENCE_ROLE.role]) {
      for (let index = 0; ; index += 1) {
        const reference = await ctx.readOptionalInput(role, index);
        if (reference === null) break;
        inputs.push(reference);
      }
    }
    const usage = contentUsage(params.usage, inputs);
    const output = await generateOriginalImage(ctx, params, params.prompt, WORK_SIDE);
    return {
      items: output.items.map((item) => ({ ...item, attributes: { ...item.attributes, usage } })),
    };
  },
});

export const SourceArtworkFromEvidenceParams = z.strictObject({
  name,
  evidence: evidenceRef().meta({ title: "原图证据", description: "同一游戏未过期的生图证据；收录不再调用模型" }),
  usage: choice({ experiment: USAGES.experiment }).meta({
    title: "用途",
    description: "证据未携带上游用途，仅可收录为实验画作",
  }),
});

export const sourceArtworkFromEvidence = defineJob({
  type: `${JOB_NAMESPACE}.source_artwork_from_evidence`,
  title: "从生成记录收录画作",
  description: "把已生成的原图原样收录为实验画作，无需重新生图和付费。",
  kind: "PRODUCTION",
  product: "source_artwork",
  max_items: 1,
  execution: "LEAF",
  params: SourceArtworkFromEvidenceParams,
  examples: [
    { title: "从已有原图收录", params: { name: "已生成原图", evidence: "image-evidence-id", usage: "experiment" } },
  ],
  timeout_ms: 60_000,
  async execute(ctx, params) {
    const image = await ctx.readEvidence(params.evidence);
    return {
      items: [
        {
          attributes: { name: params.name, usage: params.usage },
          content: { bytes: image.content, media_type: image.media_type },
          report: {
            media_type: REPORT_MEDIA_TYPE,
            bytes: new TextEncoder().encode(
              JSON.stringify({
                blocks: [
                  {
                    kind: "LIST",
                    title: "原图收录",
                    entries: ["原样保存已生成的原图，不再调用生图模型", `原图证据 ${image.id}`],
                  },
                  {
                    kind: "IMAGES",
                    title: "原图证据",
                    images: [{ label: "原图", source: { kind: "EVIDENCE", evidence_id: image.id } }],
                  },
                ],
              }),
            ),
          },
        },
      ],
    };
  },
});

export const SOURCE_ARTWORK_JOBS = [sourceArtworkGenerate, sourceArtworkFromEvidence] as const;
