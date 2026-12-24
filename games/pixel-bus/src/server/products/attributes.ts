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

/** 抽到的卡（B2-0005 §1.3）：非空的签按顺序写成 `签=词;`；手填设计、原图回放、导入、合成时为空。 */
export const cardAttribute = {
  name: "card",
  title: "抽卡记录",
  type: "STRING",
  constraints: { min_length: 1, max_length: CARD_MAX },
  required: false,
  source: "GIVEN",
  description:
    "抽到的卡：非空的签按顺序写成「签=词;」，按「签=词;」查一项；手填设计、原图回放、导入、合成、程序构造时为空（分层生成的创意卡保留在父任务）",
} as const;

export const ART_SIZE_VALUES = ART_SIZES.map((size) => ({ value: size.key, title: size.title }));
