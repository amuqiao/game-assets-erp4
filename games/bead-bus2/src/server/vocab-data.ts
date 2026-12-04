// 灵感词表与禁令（B2-0005 §1.2，RS-18）：两个数据文件是唯一来源，直接改，运行时按状态现算，不经生成脚本。
//   data/theme-words.json    题材 → 类型 → 词（全部词，不带状态）
//   data/content-rules.json  词表规则（状态为 banned 的规则下的词抽不到）与画面禁令（banned 的写进提示词）
// 状态只有 banned / allowed / pending，由用户裁定；pending 即可用，agent 不自加禁用。加载时严格校验，不合即启动失败。
import { createHash } from "node:crypto";
import { z } from "@erp4/sdk";
import rulesJson from "./data/content-rules.json" with { type: "json" };
import wordsJson from "./data/theme-words.json" with { type: "json" };
import { THEME_CATEGORIES, THEME_KINDS, type ThemeCategory, type ThemeKind } from "./vocab.ts";

export interface ThemeWord {
  readonly word: string;
  readonly kind: ThemeKind;
  readonly category: ThemeCategory;
}

export const RULE_STATUSES = { banned: "禁用", allowed: "可用", pending: "待定" } as const;
export type RuleStatus = keyof typeof RULE_STATUSES;

const PRINTABLE = z
  .string()
  .regex(/^[\x20-\x7e]+$/)
  .refine((s) => s.trim() === s && s.length > 0, "must be trimmed and non-empty");
const status = z.enum(Object.keys(RULE_STATUSES) as [RuleStatus, ...RuleStatus[]]);
const kind = z.enum(Object.keys(THEME_KINDS) as [ThemeKind, ...ThemeKind[]]);

const WordsFile = z.strictObject(
  Object.fromEntries(
    Object.keys(THEME_CATEGORIES).map((c) => [
      c,
      z.strictObject({ object: z.array(PRINTABLE), scene: z.array(PRINTABLE) }),
    ]),
  ) as Record<
    ThemeCategory,
    z.ZodObject<{ object: z.ZodArray<typeof PRINTABLE>; scene: z.ZodArray<typeof PRINTABLE> }>
  >,
);

const WordRule = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9_]*$/),
  title: z.string().min(1),
  kind,
  status,
  note: z.string(),
  words: z.array(PRINTABLE).min(1),
});
const PromptBan = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9_]*$/),
  title: z.string().min(1),
  status,
  note: z.string(),
  /** 写进英文提示词的短语，接在「Never include」与「no」之后。 */
  en: PRINTABLE,
  /** 意思相同的词表规则：本禁令为 banned 时它们也必须是 banned，免得抽到的词画不出来。 */
  word_rules: z.array(z.string()),
});
const RulesFile = z.strictObject({ word_rules: z.array(WordRule), prompt_bans: z.array(PromptBan) });

export type WordRule = z.output<typeof WordRule>;
export type PromptBan = z.output<typeof PromptBan>;

export interface VocabData {
  /** 全部词（含被禁用的）。 */
  readonly words: readonly ThemeWord[];
  readonly wordRules: readonly WordRule[];
  readonly promptBans: readonly PromptBan[];
  /** 可抽的词：不在任何 banned 词表规则下。 */
  readonly available: readonly ThemeWord[];
  /** 生效的画面禁令（banned）的英文短语，按文件顺序。 */
  readonly bans: readonly string[];
  /** 两个文件内容的短哈希，记进主题与画作的属性 `vocab_version`。 */
  readonly version: string;
}

const keyOf = (w: { word: string; kind: ThemeKind }) => `${w.kind}:${w.word.toLowerCase()}`;

const duplicates = (values: readonly string[]) => values.filter((v, i) => values.indexOf(v) !== i);

/** 解析并校验两个文件；任何不合都抛错（列出全部问题）。 */
export function parseVocabData(wordsInput: unknown, rulesInput: unknown): VocabData {
  const wordsFile = WordsFile.parse(wordsInput);
  const rulesFile = RulesFile.parse(rulesInput);
  const problems: string[] = [];
  const words: ThemeWord[] = Object.entries(wordsFile).flatMap(([category, kinds]) =>
    (Object.keys(THEME_KINDS) as ThemeKind[]).flatMap((k) =>
      kinds[k].map((word) => ({ word, kind: k, category: category as ThemeCategory })),
    ),
  );
  for (const d of new Set(duplicates(words.map(keyOf)))) problems.push(`word ${d} is listed more than once`);
  const known = new Set(words.map(keyOf));

  const ruleIds = rulesFile.word_rules.map((r) => r.id);
  for (const d of new Set(duplicates(ruleIds))) problems.push(`word rule id ${d} is repeated`);
  const ruled = new Map<string, string>();
  for (const rule of rulesFile.word_rules)
    for (const word of rule.words) {
      const key = keyOf({ word, kind: rule.kind });
      if (!known.has(key)) problems.push(`word rule ${rule.id}: ${rule.kind} word "${word}" is not in the word list`);
      const other = ruled.get(key);
      if (other !== undefined) problems.push(`word rule ${rule.id}: "${word}" is already under word rule ${other}`);
      ruled.set(key, rule.id);
    }

  const banIds = rulesFile.prompt_bans.map((b) => b.id);
  for (const d of new Set(duplicates(banIds))) problems.push(`prompt ban id ${d} is repeated`);
  const ruleById = new Map(rulesFile.word_rules.map((r) => [r.id, r]));
  for (const ban of rulesFile.prompt_bans)
    for (const id of ban.word_rules) {
      const rule = ruleById.get(id);
      if (rule === undefined) problems.push(`prompt ban ${ban.id}: unknown word rule ${id}`);
      else if (ban.status === "banned" && rule.status !== "banned")
        problems.push(`prompt ban ${ban.id} is banned but its word rule ${id} is ${rule.status}`);
    }
  if (problems.length > 0) throw new Error(`invalid bead-bus2 vocab data:\n${problems.join("\n")}`);

  const bannedWords = new Set(
    rulesFile.word_rules
      .filter((r) => r.status === "banned")
      .flatMap((r) => r.words.map((word) => keyOf({ word, kind: r.kind }))),
  );
  return {
    words,
    wordRules: rulesFile.word_rules,
    promptBans: rulesFile.prompt_bans,
    available: words.filter((w) => !bannedWords.has(keyOf(w))),
    bans: rulesFile.prompt_bans.filter((b) => b.status === "banned").map((b) => b.en),
    version: createHash("sha256")
      .update(JSON.stringify([wordsInput, rulesInput]))
      .digest("hex")
      .slice(0, 12),
  };
}

/** 当前的词表与禁令（模块加载时解析一次）。 */
export const VOCAB: VocabData = parseVocabData(wordsJson, rulesJson);
