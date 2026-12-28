// 风格类产品与它们的 Job（ADR-0042 §1、§3、§6、§12，M11 阶段 1）：参考图 `reference_image`（导入或生图）、画风
// `style`（定版：选参考图、写说明）；「参考图生成」同一个 Job 也是「带画风生图」的最小验证：给了画风就把它的参考图
// 经 `readInput("style.references", i)` 读出，作为 `references` 交给 `images.generate`，提示词前缀与禁止事项并入提示词。
// 报告先结论（要求、实测、判定对照），再按生产链路一步一节（ADR-0023 §2）。

import { defineJob, defineProduct, type InputItem, itemRef, REPORT_MEDIA_TYPE, type ReportBlock, z } from "@erp4/sdk";
import { JOB_NAMESPACE } from "../../shared/game.ts";
import { IMAGES_GENERATE } from "../art/jobs.ts";
import { conclusionTable, step } from "../art/report-parts.ts";
import {
  contentUsage,
  inheritedProductionUsageParam,
  productionUsageAttribute,
  productionUsageParam,
} from "../content-usage.ts";
import {
  encodeStyle,
  measureReferenceImage,
  STYLE_FIELDS,
  STYLE_MEDIA_TYPE,
  STYLE_TEXT_MAX,
  type StyleContent,
  validateReferenceImage,
  validateStyleContent,
} from "./content.ts";
import { generateOriginalImage, originalImageParams } from "./generate.ts";
import { REFERENCE_ROLE, specifiedProblems } from "./specified.ts";

export * from "./content.ts";

/** 一件画风最多几张参考图（OpenAI `images.edit` 最多收 16 张；留余量给以后的衍生参考）。 */
export const STYLE_REFERENCES_MAX = 8;
/** 名称与版本标签的长度上限。 */
const NAME_MAX = 60;
const LABEL_MAX = 40;

const name = {
  name: "name",
  title: "名称",
  type: "STRING",
  constraints: { min_length: 1, max_length: NAME_MAX },
  required: true,
  source: "GIVEN",
} as const;

export const referenceImage = defineProduct({
  id: "reference_image",
  title: "参考图",
  description: "导入或生成的参考原画，用于画风、引导生图及原图转换，不直接交付游戏",
  attributes: [
    name,
    productionUsageAttribute,
    {
      name: "width",
      title: "宽",
      type: "INTEGER",
      constraints: { min: 1, max: 2048 },
      unit: "px",
      required: true,
      source: "MEASURED",
      key: true,
    },
    {
      name: "height",
      title: "高",
      type: "INTEGER",
      constraints: { min: 1, max: 2048 },
      unit: "px",
      required: true,
      source: "MEASURED",
      key: true,
    },
  ],
  title_attribute: "name",
  summary_attributes: ["production_usage", "width", "height"],
  media: { content: ["image/png"], report: [REPORT_MEDIA_TYPE] },
  // 生成时带的画风（可选）：来源链看得出这张参考按哪版画风生成；导入的参考没有。派生自的参考图是指定参考（ADR-0042 §6）。
  sources: [
    { role: "style", title: "画风", product: "style", required: false },
    {
      role: "derived_from_reference",
      title: "衍生自参考图",
      product: "reference_image",
      required: false,
      many: { min: 1, max: 2 },
      reference: true,
    },
  ].map((source) => ({ ...source, production_only: true })),
  validate_content: validateReferenceImage,
  measure_content: measureReferenceImage,
  importable: true,
  appearance: { icon: "PICTURE", color: "GEEKBLUE" },
});

export const style = defineProduct({
  id: "style",
  title: "画风",
  description: "定版的画风：选中的参考图与描述、禁止事项、提示词前缀；件 id 就是版本，改画风 = 再定版一件",
  attributes: [
    name,
    productionUsageAttribute,
    {
      name: "label",
      title: "版本标签",
      type: "STRING",
      constraints: { min_length: 1, max_length: LABEL_MAX },
      required: true,
      source: "GIVEN",
      key: true,
      description: "只给人读，不查重",
    },
    {
      name: "reference_count",
      title: "参考图张数",
      type: "INTEGER",
      constraints: { min: 1, max: STYLE_REFERENCES_MAX },
      required: true,
      source: "GIVEN",
      key: true,
      description: "定版 Job 按实际绑定的参考件数写入，并核对与来源数一致（原件里没有参考，不能由平台量出）",
    },
  ],
  title_attribute: "name",
  summary_attributes: ["production_usage", "label", "reference_count"],
  media: { content: [STYLE_MEDIA_TYPE], report: [REPORT_MEDIA_TYPE], fields: STYLE_FIELDS },
  sources: [
    {
      role: "references",
      title: "参考图",
      product: "reference_image",
      required: true,
      many: { min: 1, max: STYLE_REFERENCES_MAX },
      required_on_restore: true,
      propagate: true,
    },
  ].map((source) => ({ ...source, production_only: true })),
  validate_content: validateStyleContent,
  appearance: { icon: "EXPERIMENT", color: "MAGENTA" },
});

const text = (title: string, description: string) =>
  z.string().max(STYLE_TEXT_MAX).default("").meta({ title, description });

export const StyleFinalizeParams = z.strictObject({
  production_usage: inheritedProductionUsageParam,
  name: z.string().min(1).max(NAME_MAX).meta({ title: "名称" }),
  label: z.string().min(1).max(LABEL_MAX).meta({ title: "版本标签", description: "只给人读，如 v1、偏暖" }),
  references: z
    .array(itemRef("reference_image"))
    .min(1)
    .max(STYLE_REFERENCES_MAX)
    .meta({ title: "参考图", description: "按顺序；生图时按这个顺序交给模型" }),
  description: text("描述", "这套画风是什么样子（给人读，也可写进提示词前缀）"),
  forbidden: text("禁止事项", "生图时并在提示词最后，如「参考只学风格，不照搬造型」"),
  prompt_prefix: text("提示词前缀", "生图时放在提示词最前"),
});

const summaryOf = (value: string) => (value === "" ? "（空）" : value);

/** 定版报告：结论 → 定版（选了哪些参考、写入的说明）。 */
function finalizeReport(references: readonly InputItem[], content: StyleContent): ReportBlock[] {
  return [
    conclusionTable([
      {
        item: "参考图",
        requirement: `1–${STYLE_REFERENCES_MAX} 张`,
        measured: `${references.length} 张`,
        verdict: "通过",
      },
    ]),
    step("定版", `选了 ${references.length} 张参考，写入描述、禁止事项与提示词前缀`, [
      {
        kind: "TABLE",
        title: "选中的参考",
        columns: [
          { key: "order", label: "顺序" },
          { key: "name", label: "名称" },
          { key: "size", label: "宽 × 高" },
          { key: "item", label: "件" },
        ],
        rows: references.map((r, i) => ({
          order: i + 1,
          name: String(r.attributes.name),
          size: `${r.attributes.width} × ${r.attributes.height}`,
          item: r.item_id,
        })),
      },
      {
        kind: "TABLE",
        title: "写入的说明",
        columns: [
          { key: "field", label: "字段" },
          { key: "value", label: "内容" },
        ],
        rows: STYLE_FIELDS.map((f) => ({ field: f.title, value: summaryOf(content[f.key]) })),
      },
    ]),
  ];
}

const report = (blocks: readonly ReportBlock[]) => ({
  bytes: new TextEncoder().encode(JSON.stringify({ blocks })),
  media_type: REPORT_MEDIA_TYPE,
});

export const styleFinalize = defineJob({
  type: `${JOB_NAMESPACE}.style_finalize`,
  title: "画风定版",
  description: "选择参考图并写下风格要求，保存为可在后续生图中反复使用的画风。",
  kind: "PRODUCTION",
  product: "style",
  max_items: 1,
  execution: "LEAF",
  inputs: ["references"],
  errors: ["PIXEL_BUS_USAGE_NOT_ALLOWED"],
  params: StyleFinalizeParams,
  async execute(ctx, params) {
    // 读实际绑定的参考（直到没有），张数写进属性；与参数里的件数对不上是平台违约，不落件。
    const references: InputItem[] = [];
    for (let i = 0; ; i += 1) {
      const reference = await ctx.readOptionalInput("references", i);
      if (reference === null) break;
      references.push(reference);
    }
    if (references.length !== params.references.length)
      throw new Error(`bound ${references.length} references, the parameters name ${params.references.length}`);
    const content: StyleContent = {
      description: params.description,
      forbidden: params.forbidden,
      prompt_prefix: params.prompt_prefix,
    };
    return {
      items: [
        {
          attributes: {
            name: params.name,
            label: params.label,
            reference_count: references.length,
            production_usage: contentUsage(params.production_usage, references),
          },
          content: { bytes: encodeStyle(content), media_type: STYLE_MEDIA_TYPE },
          report: report(finalizeReport(references, content)),
        },
      ],
    };
  },
});

export const ReferenceGenerateParams = z
  .strictObject({
    ...originalImageParams,
    production_usage: productionUsageParam,
    prompt: z.string().min(1).max(STYLE_TEXT_MAX).meta({ title: "画面", description: "这张参考图画什么" }),
  })
  .superRefine((p, issue) => {
    for (const { path, message } of specifiedProblems(p, [REFERENCE_ROLE]))
      issue.addIssue({ code: "custom", path: [path], message });
  });

export const referenceImageGenerate = defineJob({
  type: `${JOB_NAMESPACE}.reference_image_generate`,
  title: "AI 参考图生成",
  description: "按描述生成一张参考图，可使用已有画风。用于确定风格和指导后续素材生产。",
  kind: "PRODUCTION",
  product: "reference_image",
  max_items: 1,
  execution: "ORCHESTRATED",
  inputs: ["style", REFERENCE_ROLE.role],
  child_types: [IMAGES_GENERATE],
  paid: true,
  errors: ["PIXEL_BUS_USAGE_NOT_ALLOWED", "PIXEL_BUS_NO_CANDIDATE", "PIXEL_BUS_REFERENCE_UNUSABLE"],
  params: ReferenceGenerateParams,
  examples: [{ title: "独立角色参考图", params: { name: "车站小猫", prompt: "一只圆头橘猫，浅色背景，柔和黏土质感" } }],
  timeout_ms: 600_000,
  async run(ctx, params) {
    const inputs: InputItem[] = [];
    const sourceStyle = await ctx.readOptionalInput("style");
    if (sourceStyle !== null) inputs.push(sourceStyle);
    for (const role of ["style.references", "derived_from_reference"]) {
      for (let i = 0; ; i++) {
        const item = await ctx.readOptionalInput(role, i);
        if (item === null) break;
        inputs.push(item);
      }
    }
    const usage = contentUsage(params.production_usage, inputs);
    const result = await generateOriginalImage(ctx, params, params.prompt);
    return {
      ...result,
      items: result.items.map((item) => ({ ...item, attributes: { ...item.attributes, production_usage: usage } })),
    };
  },
});

export const STYLE_PRODUCTS = [referenceImage, style] as const;
export const STYLE_JOBS = [styleFinalize, referenceImageGenerate] as const;
