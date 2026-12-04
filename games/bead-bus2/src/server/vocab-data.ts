// 抽签与写画面的数据文件（B2-0005 §1，RS-18）：都在 `data/`，是唯一来源，直接改，运行时按状态现算，不经生成脚本。
//   characters.json     角色池：池 id → 中文名与词
//   pairings.json       搭配池：池 id → 中文名、kind（object / scene）与词
//   content-rules.json  词表规则（banned 的规则下的词抽不到，按词在所有池里匹配，一个词可属几条规则）与画面禁令
//   picture-prompt.md   写画面的 system prompt 模板，`{{bans}}` 处填生效的画面禁令
// 池由数据定义，代码不出现具体池名。状态只有 banned / allowed / pending，由用户裁定；pending 即可用，agent 不自加禁用。
// 加载时严格校验，不合即启动失败。
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { z } from "@erp4/sdk";
import charactersJson from "./data/characters.json" with { type: "json" };
import rulesJson from "./data/content-rules.json" with { type: "json" };
import pairingsJson from "./data/pairings.json" with { type: "json" };
import { PAIRING_KINDS, type PairingKind } from "./vocab.ts";

export const RULE_STATUSES = { banned: "禁用", allowed: "可用", pending: "待定" } as const;
export type RuleStatus = keyof typeof RULE_STATUSES;

const PRINTABLE = z
  .string()
  .regex(/^[\x20-\x7e]+$/)
  .refine((s) => s.trim() === s && s.length > 0, "must be trimmed and non-empty");
const ID = z.string().regex(/^[a-z][a-z0-9_]*$/);
const status = z.enum(Object.keys(RULE_STATUSES) as [RuleStatus, ...RuleStatus[]]);
const kind = z.enum(Object.keys(PAIRING_KINDS) as [PairingKind, ...PairingKind[]]);

const CharacterPoolEntry = z.strictObject({ name: z.string().min(1), words: z.array(PRINTABLE).min(1) });
const PairingPoolEntry = CharacterPoolEntry.extend({ kind });
const CharactersFile = z.record(ID, CharacterPoolEntry);
const PairingsFile = z.record(ID, PairingPoolEntry);

const WordRule = z.strictObject({
  id: ID,
  title: z.string().min(1),
  status,
  note: z.string(),
  words: z.array(PRINTABLE).min(1),
});
const PromptBan = z.strictObject({
  id: ID,
  title: z.string().min(1),
  status,
  note: z.string(),
  /** 写进英文提示词的短语，接在「Never write about」之后。 */
  en: PRINTABLE,
  /** 意思相同的词表规则：本禁令为 banned 时它们也必须是 banned，免得抽到的词画不出来。 */
  word_rules: z.array(z.string()),
});
const RulesFile = z.strictObject({ word_rules: z.array(WordRule), prompt_bans: z.array(PromptBan) });

export type WordRule = z.output<typeof WordRule>;
export type PromptBan = z.output<typeof PromptBan>;

/** 一个池：全部词与可抽的词（不在任何 banned 词表规则下）。 */
export interface Pool {
  readonly id: string;
  readonly name: string;
  readonly words: readonly string[];
  readonly available: readonly string[];
}
export interface PairingPool extends Pool {
  readonly kind: PairingKind;
}

export interface VocabData {
  readonly characterPools: readonly Pool[];
  readonly pairingPools: readonly PairingPool[];
  readonly wordRules: readonly WordRule[];
  readonly promptBans: readonly PromptBan[];
  /** 生效的画面禁令（banned）的英文短语，按文件顺序。 */
  readonly bans: readonly string[];
  /** 写画面的 system prompt 模板（含 `{{bans}}` 占位符）。 */
  readonly template: string;
  /** 四个文件内容的短哈希，记进画作的属性 `vocab_version`。 */
  readonly version: string;
}

export const BANS_PLACEHOLDER = "{{bans}}";

const duplicates = (values: readonly string[]) => values.filter((v, i) => values.indexOf(v) !== i);

/** 解析并校验四个文件；任何不合都抛错（列出全部问题）。 */
export function parseVocabData(
  charactersInput: unknown,
  pairingsInput: unknown,
  rulesInput: unknown,
  template: string,
): VocabData {
  const characters = CharactersFile.parse(charactersInput);
  const pairings = PairingsFile.parse(pairingsInput);
  const rules = RulesFile.parse(rulesInput);
  const problems: string[] = [];

  const poolIds = [...Object.keys(characters), ...Object.keys(pairings)];
  for (const d of new Set(duplicates(poolIds))) problems.push(`pool id ${d} is used by both files`);
  if (Object.keys(characters).length === 0) problems.push("characters.json has no pool");
  if (Object.keys(pairings).length === 0) problems.push("pairings.json has no pool");
  const allWords = new Set<string>();
  for (const [id, pool] of [...Object.entries(characters), ...Object.entries(pairings)]) {
    const lower = pool.words.map((w) => w.toLowerCase());
    for (const d of new Set(duplicates(lower))) problems.push(`pool ${id}: word "${d}" is listed more than once`);
    for (const w of lower) allWords.add(w);
  }

  for (const d of new Set(duplicates(rules.word_rules.map((r) => r.id))))
    problems.push(`word rule id ${d} is repeated`);
  // 一个词可以属于几条规则（如 church 既是同义词又是宗教建筑），任一条为 banned 即抽不到。
  for (const rule of rules.word_rules) {
    for (const d of new Set(duplicates(rule.words.map((w) => w.toLowerCase()))))
      problems.push(`word rule ${rule.id}: "${d}" is listed more than once`);
    for (const word of rule.words)
      if (!allWords.has(word.toLowerCase())) problems.push(`word rule ${rule.id}: "${word}" is not in any pool`);
  }

  for (const d of new Set(duplicates(rules.prompt_bans.map((b) => b.id))))
    problems.push(`prompt ban id ${d} is repeated`);
  const ruleById = new Map(rules.word_rules.map((r) => [r.id, r]));
  for (const ban of rules.prompt_bans)
    for (const id of ban.word_rules) {
      const rule = ruleById.get(id);
      if (rule === undefined) problems.push(`prompt ban ${ban.id}: unknown word rule ${id}`);
      else if (ban.status === "banned" && rule.status !== "banned")
        problems.push(`prompt ban ${ban.id} is banned but its word rule ${id} is ${rule.status}`);
    }

  const placeholders = template.match(/\{\{[^}]*\}\}/g) ?? [];
  if (placeholders.length !== 1 || placeholders[0] !== BANS_PLACEHOLDER)
    problems.push(`picture-prompt.md must contain ${BANS_PLACEHOLDER} exactly once and no other placeholder`);
  if (problems.length > 0) throw new Error(`invalid bead-bus2 vocab data:\n${problems.join("\n")}`);

  const banned = new Set(
    rules.word_rules.filter((r) => r.status === "banned").flatMap((r) => r.words.map((w) => w.toLowerCase())),
  );
  const pool = (id: string, entry: { name: string; words: string[] }): Pool => ({
    id,
    name: entry.name,
    words: entry.words,
    available: entry.words.filter((w) => !banned.has(w.toLowerCase())),
  });
  return {
    characterPools: Object.entries(characters).map(([id, entry]) => pool(id, entry)),
    pairingPools: Object.entries(pairings).map(([id, entry]) => ({ ...pool(id, entry), kind: entry.kind })),
    wordRules: rules.word_rules,
    promptBans: rules.prompt_bans,
    bans: rules.prompt_bans.filter((b) => b.status === "banned").map((b) => b.en),
    template,
    version: createHash("sha256")
      .update(JSON.stringify([charactersInput, pairingsInput, rulesInput, template]))
      .digest("hex")
      .slice(0, 12),
  };
}

/** 当前的数据（模块加载时解析一次）。 */
export const VOCAB: VocabData = parseVocabData(
  charactersJson,
  pairingsJson,
  rulesJson,
  readFileSync(new URL("./data/picture-prompt.md", import.meta.url), "utf8"),
);
