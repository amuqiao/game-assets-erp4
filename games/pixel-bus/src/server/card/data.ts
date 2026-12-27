// 创意卡的内容规则（`data/content-rules.json`）：词表与画面禁令由用户裁定，「待定」即可用。
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { z } from "@erp4/sdk";

export const RULE_STATUSES = { banned: "禁用", allowed: "可用", pending: "待定" } as const;
export type RuleStatus = keyof typeof RULE_STATUSES;

/** 词的长度上限（创意要求里填的词同此）。 */
export const WORD_MAX = 60;
/** 旧画作属性 `card` 的长度上限。 */
export const CARD_MAX = 1_000;

const NAME = /^[a-z][a-z0-9_]*$/;
const PRINTABLE = z
  .string()
  .regex(/^[\x20-\x7e]+$/)
  .refine((s) => s.trim() === s && s.length > 0, "must be trimmed and non-empty");
const status = z.enum(Object.keys(RULE_STATUSES) as [RuleStatus, ...RuleStatus[]]);

const WordRule = z.strictObject({
  id: z.string().regex(NAME),
  title: z.string().min(1),
  status,
  note: z.string(),
  words: z.array(PRINTABLE).min(1),
});
const PromptBan = z.strictObject({
  id: z.string().regex(NAME),
  title: z.string().min(1),
  status,
  note: z.string(),
  /** 策划时交给模型的英文短语。 */
  en: PRINTABLE,
  /** 意思相同的词表规则：本禁令为 banned 时它们也必须是 banned，免得抽到的词画不出来。 */
  word_rules: z.array(z.string()),
});
const RulesFile = z.strictObject({ word_rules: z.array(WordRule), prompt_bans: z.array(PromptBan) });

export interface ContentRules {
  readonly wordRules: readonly z.output<typeof WordRule>[];
  /** 生效的画面禁令（banned）的英文短语，按文件顺序。 */
  readonly bans: readonly string[];
}

/** 随机流的域分离值：sha256 的前 64 位。 */
export const streamOf = (name: string): bigint =>
  BigInt(`0x${createHash("sha256").update(name).digest("hex").slice(0, 16)}`);

const duplicates = (values: readonly string[]) => [...new Set(values.filter((v, i) => values.indexOf(v) !== i))];

/** 解析并校验内容规则；任何不合都抛错（列出全部问题）。 */
export function parseContentRules(input: unknown): ContentRules {
  const problems: string[] = [];
  const rules = RulesFile.parse(input);
  for (const d of duplicates(rules.word_rules.map((r) => r.id))) problems.push(`word rule id ${d} is repeated`);
  for (const rule of rules.word_rules) {
    for (const d of duplicates(rule.words.map((w) => w.toLowerCase())))
      problems.push(`word rule ${rule.id}: "${d}" is listed more than once`);
  }
  for (const d of duplicates(rules.prompt_bans.map((b) => b.id))) problems.push(`prompt ban id ${d} is repeated`);
  const ruleById = new Map(rules.word_rules.map((r) => [r.id, r]));
  for (const ban of rules.prompt_bans)
    for (const id of ban.word_rules) {
      const rule = ruleById.get(id);
      if (rule === undefined) problems.push(`prompt ban ${ban.id}: unknown word rule ${id}`);
      else if (ban.status === "banned" && rule.status !== "banned")
        problems.push(`prompt ban ${ban.id} is banned but its word rule ${id} is ${rule.status}`);
    }
  if (problems.length > 0) throw new Error(`invalid pixel-bus content rules:\n${problems.join("\n")}`);
  return {
    wordRules: rules.word_rules,
    bans: rules.prompt_bans.filter((b) => b.status === "banned").map((b) => b.en),
  };
}

/** 当前的内容规则（模块加载时解析一次）。 */
export const CONTENT_RULES: ContentRules = parseContentRules(
  JSON.parse(readFileSync(new URL("../data/content-rules.json", import.meta.url), "utf8")),
);
