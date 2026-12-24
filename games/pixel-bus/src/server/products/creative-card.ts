import { type AttributeValues, defineProduct, REPORT_MEDIA_TYPE, z } from "@erp4/sdk";
import { CreativeRecord } from "../card/concept.ts";
import { STRATEGIES } from "../card/params.ts";

/** 创意原件与生产、复用共用同一个合同，件的身份由库存维护。 */
export function decodeCreativeCard(content: Uint8Array): CreativeRecord {
  return CreativeRecord.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(content)));
}

export function validateCreativeCardContent(content: Uint8Array): readonly string[] {
  try {
    decodeCreativeCard(content);
    return [];
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof TypeError || error instanceof z.ZodError)
      return ["创意卡原件不符合合同，请查看策划任务的输出"];
    throw error;
  }
}

/** 展示、筛选所用的属性由正文量取，不能单独填写一套不同的描述。 */
export function creativeCardAttributes(content: Uint8Array): AttributeValues {
  const { ingredients, concept, model } = decodeCreativeCard(content);
  return {
    title: concept.title,
    subject: concept.subject,
    summary_zh: concept.summary_zh,
    strategy: ingredients.strategy,
    vocab_version: ingredients.vocab_version,
    seed: ingredients.seed,
    model,
  };
}

export const creativeCard = defineProduct({
  id: "creative_card",
  title: "创意卡",
  description: "与画幅无关的创意策划。保留主体、画面故事和抽取依据，可多次用于不同画幅与生图方式。",
  attributes: [
    {
      name: "title",
      title: "名称",
      type: "STRING",
      constraints: { min_length: 1, max_length: 32 },
      required: true,
      source: "MEASURED",
    },
    {
      name: "subject",
      title: "主体",
      type: "STRING",
      constraints: { min_length: 1, max_length: 60 },
      required: true,
      source: "MEASURED",
      key: true,
    },
    {
      name: "summary_zh",
      title: "创意说明",
      type: "STRING",
      constraints: { min_length: 1, max_length: 160 },
      required: true,
      source: "MEASURED",
    },
    {
      name: "strategy",
      title: "创意方式",
      type: "ENUM",
      enum_values: Object.entries(STRATEGIES).map(([value, title]) => ({ value, title })),
      required: true,
      source: "MEASURED",
      key: true,
    },
    {
      name: "vocab_version",
      title: "词库与抽取版本",
      type: "STRING",
      constraints: { min_length: 16, max_length: 16 },
      required: true,
      source: "MEASURED",
    },
    {
      name: "seed",
      title: "抽取种子",
      type: "INTEGER",
      constraints: { min: 0, max: 2 ** 32 - 1 },
      required: true,
      source: "MEASURED",
    },
    { name: "model", title: "策划模型", type: "STRING", required: true, source: "MEASURED" },
  ],
  title_attribute: "title",
  description_attribute: "summary_zh",
  summary_attributes: ["subject", "strategy"],
  media: {
    content: ["application/json"],
    report: [REPORT_MEDIA_TYPE],
    fields: [
      { key: "concept", title: "创意内容" },
      { key: "ingredients", title: "抽取与人工要求" },
      { key: "model", title: "策划模型" },
    ],
  },
  validate_content: validateCreativeCardContent,
  measure_content: creativeCardAttributes,
  importable: false,
  appearance: { icon: "FILE_TEXT", color: "PURPLE" },
});
