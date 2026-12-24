// 抽卡参数（B2-0005 §1.3）：`card` 直接给某些签的词，`pools` 限定某些签只在这些池里抽。每个签一个可选字段、池用
// choice()，标题取自数据（签名、词表的 # title:），工作台表单显示中文名。
// `design` 给出记下的设计（重放、调优比较模板时不再调文本模型）。
import { choice, z } from "@erp4/sdk";
import { CARDS, type CardData, type Pool, WORD_MAX } from "./data.ts";

const WORD = z
  .string()
  .min(1)
  .max(WORD_MAX)
  .regex(/^[\x20-\x7e]+$/, "只能用英文字符")
  .refine((s) => s.trim() === s, "首尾不能有空白")
  .refine((s) => !/[;=]/.test(s), "不能含 ; 或 =");

/** 抽卡覆盖的参数形状（各链路共用）。 */
export function cardShape(data: CardData = CARDS) {
  const banned = new Set(
    data.wordRules.filter((r) => r.status === "banned").flatMap((r) => r.words.map((w) => w.toLowerCase())),
  );
  const naming = data.slots.find((s) => s.names_item)?.key;
  return {
    card: z
      .strictObject(
        Object.fromEntries(
          data.slots.map((s) => [
            s.key,
            WORD.nullable()
              .optional()
              .meta({
                title: s.title,
                ...(s.names_item ? { "x-parameter-role": "REQUIRED_SUBJECT" } : {}),
              }),
          ]),
        ),
      )
      .optional()
      .superRefine((card, issue) => {
        for (const [slot, word] of Object.entries(card ?? {})) {
          if (word === null && slot === naming)
            issue.addIssue({ code: "custom", path: [slot], message: `${slot} 是题材，不能为空` });
          if (word !== null && word !== undefined && banned.has(word.toLowerCase()))
            issue.addIssue({ code: "custom", path: [slot], message: `「${word}」已被禁用` });
        }
      })
      .meta({
        title: "指定画面内容",
        description: "指定的英文内容必须保留。未指定的词随机抽取，模型可以改编。设为不使用则排除该项。",
        "x-parameter-role": "ART_SUBJECTS",
      }),
    pools: z
      .strictObject(
        Object.fromEntries(
          data.slots.map((s) => [
            s.key,
            z
              .array(choice(Object.fromEntries(s.pools.map((p) => [p.key, (data.pools.get(p.key) as Pool).title]))))
              .min(1)
              .optional()
              .meta({ title: s.title }),
          ]),
        ),
      )
      .optional()
      .meta({
        title: "限定随机范围",
        "x-parameter-role": "ART_POOLS",
        description: "只从所选范围中随机选择内容，未设置的项目使用全部范围",
      }),
  };
}

/** 记下的设计：字段名 → 文字（重放、调优时给出，不再调文本模型）。 */
export function designRecord(key: string, data: CardData = CARDS) {
  const pictureDesign = data.designs.get(key);
  if (!pictureDesign) throw new Error("Missing picture design declaration");
  return z.strictObject(
    Object.fromEntries(
      pictureDesign.fields.map((field) => [
        field.key,
        z
          .string()
          .min(field.empty_ok ? 0 : 1)
          .max(field.max)
          .meta({
            title: field.title,
            description: field.ascii ? `用英文填写，最多 ${field.max} 个字符` : `用中文填写，最多 ${field.max} 个字符`,
          }),
      ]),
    ),
  );
}
