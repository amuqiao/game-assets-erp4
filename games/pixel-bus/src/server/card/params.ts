import { choice, z } from "@erp4/sdk";
import { CONTENT_RULES, WORD_MAX } from "./data.ts";
import { CATEGORY_TITLES } from "./vocabulary.ts";

export const STRATEGIES = { free: "自由创作", guided: "方向引导", collision: "灵感碰撞" } as const;
export const DIRECTIONS = { natural: "自然表现", personify: "拟人化", contrast: "反差趣味" } as const;
export const SUBJECT_WEIGHTS = {
  animal: 30,
  food: 20,
  plant: 8,
  object: 12,
  vehicle: 10,
  person: 10,
  fantasy: 10,
} as const;
export const bannedWords = CONTENT_RULES.wordRules.filter((r) => r.status === "banned").flatMap((r) => r.words);
export function contains(text: string, phrase: string) {
  const value = text.toLowerCase(),
    word = phrase.toLowerCase();
  for (let at = value.indexOf(word); at >= 0; at = value.indexOf(word, at + 1)) {
    if (!/[a-z0-9]/.test(value.charAt(at - 1)) && !/[a-z0-9]/.test(value.charAt(at + word.length))) return true;
  }
  return false;
}
const WORD = z
  .string()
  .min(1)
  .max(WORD_MAX)
  .regex(/^[\x20-\x7e]+$/, "只能用英文字符")
  .refine((s) => s.trim() === s, "首尾不能有空白")
  .refine((s) => !/[;=]/.test(s), "不能含 ; 或 =")
  .refine((s) => !bannedWords.some((w) => contains(s, w)), "含已禁用的词");
const categories = Object.fromEntries(
  Object.keys(SUBJECT_WEIGHTS).map((k) => [k, CATEGORY_TITLES[k as keyof typeof SUBJECT_WEIGHTS]]),
) as Record<keyof typeof SUBJECT_WEIGHTS, string>;
const BriefSchema = z
  .strictObject({
    strategy: choice(STRATEGIES)
      .optional()
      .meta({ title: "创作方式", description: "默认方向引导。自由创作只定主体，灵感碰撞会提供额外联想。" }),
    subject: WORD.optional().meta({ title: "指定主体", description: "英文，例如 sandwich。留空按类别抽取。" }),
    category: choice(categories).optional().meta({ title: "主体类别", description: "留空在所有主体类别中抽取。" }),
    direction: choice(DIRECTIONS).optional().meta({ title: "创作方向", description: "仅限方向引导，留空随机。" }),
    inspirations: z
      .array(WORD)
      .min(1)
      .max(2)
      .optional()
      .meta({ title: "灵感词", description: "碰撞时可给一至两个英文联想，留空随机，模型可舍弃。" }),
    required: z
      .array(WORD)
      .min(1)
      .max(3)
      .optional()
      .meta({ title: "必须出现", description: "英文短语，最多三项。小画幅请精简。" }),
    excluded: z
      .array(WORD)
      .min(1)
      .max(3)
      .optional()
      .meta({ title: "排除内容", description: "画面禁止出现的英文短语，最多三项。" }),
  })
  .superRefine((b, c) => {
    const issue = (k: string, message: string) => c.addIssue({ code: "custom", path: [k], message });
    if (b.subject && b.category) issue("category", "指定主体与限定类别只能选一种");
    if (b.direction && (b.strategy ?? "guided") !== "guided") issue("direction", "只有方向引导可以指定方向");
    if (b.inspirations && b.strategy !== "collision") issue("inspirations", "只有灵感碰撞可以指定灵感词");
    const positive = [...(b.subject ? [b.subject] : []), ...(b.required ?? []), ...(b.inspirations ?? [])];
    if (positive.some((w) => b.excluded?.some((x) => contains(w, x)))) issue("excluded", "与主体、灵感或必含短语冲突");
    const words = [...positive, ...(b.excluded ?? [])].map((s) => s.toLowerCase());
    if (new Set(words).size !== words.length) issue("subject", "请勿重复指定相同的词");
  });
export type Brief = z.output<typeof BriefSchema>;
/** 创意要求参数。 */
export const briefParam = BriefSchema.optional().meta({
  title: "创意要求",
  "x-parameter-role": "CREATIVE_BRIEF",
});
