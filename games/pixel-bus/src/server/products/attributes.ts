import { ART_SIZES, CARD_MAX } from "../index.ts";

/** 产品声明共用的属性辅助。 */

export type Extra = { key?: true; unit?: string; description?: string; required?: false };
export const integer = (name: string, title: string, min: number, max: number, extra: Extra = {}) =>
  ({ name, title, type: "INTEGER", constraints: { min, max }, required: true, source: "MEASURED", ...extra }) as const;
export const decimal = (name: string, title: string, min: number, max: number | undefined, extra: Extra = {}) =>
  ({
    name,
    title,
    type: "DECIMAL",
    constraints: max === undefined ? { min } : { min, max },
    required: true,
    source: "MEASURED",
    ...extra,
  }) as const;
export const boolean = (name: string, title: string, extra: Extra = {}) =>
  ({ name, title, type: "BOOLEAN", required: true, source: "MEASURED", ...extra }) as const;

/** 记录的模型名（供应商的模型 id 原文）：可空，后续新增模型不改声明。 */
export const vocabVersion = (description: string) =>
  ({
    name: "vocab_version",
    title: "数据版本",
    type: "STRING",
    constraints: { min_length: 12, max_length: 12 },
    required: false,
    source: "GIVEN",
    description,
  }) as const;

export const cardAttribute = {
  name: "card",
  title: "创意摘要",
  type: "STRING",
  constraints: { min_length: 1, max_length: CARD_MAX },
  required: false,
  source: "GIVEN",
  description: "创意卡的中文摘要。分层生成的完整创意与设计保留在父任务。",
} as const;

export const ART_SIZE_VALUES = ART_SIZES.map((size) => ({ value: size.key, title: size.title }));
