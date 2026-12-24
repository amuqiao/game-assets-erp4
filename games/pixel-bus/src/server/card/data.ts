import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { z } from "@erp4/sdk";

import { VOCAB_VERSION } from "./vocabulary.ts";
export const RULE_STATUSES = { banned: "禁用", allowed: "可用", pending: "待定" } as const;
export type RuleStatus = keyof typeof RULE_STATUSES;

/** 词的长度上限（覆盖卡里的词同此）。 */
export const WORD_MAX = 60;
/** 属性 `card` 的长度上限。 */
export const CARD_MAX = 1_000;
/** 三种出图的模板（代码按这三个键取）。 */
export const IMAGE_KEYS = ["whole", "sprite", "backdrop"] as const;
export type ImageKey = (typeof IMAGE_KEYS)[number];
/** 美术设计模板可用的变量。 */
export const DESIGN_VARIABLES = ["words", "width", "height", "composition", "brief", "bans"] as const;
/** 生图模板可用的变量。 */
export const IMAGE_VARIABLES = ["colors", "bans", "grid"] as const;
/** 件的名称上限（设计字段 `title` 的 `max` 不得超过）。 */
const TITLE_MAX = 20;

const NAME = /^[a-z][a-z0-9_]*$/;
const PLACEHOLDER = /\{\{([^{}]*)\}\}/g;
const PRINTABLE = z
  .string()
  .regex(/^[\x20-\x7e]+$/)
  .refine((s) => s.trim() === s && s.length > 0, "must be trimmed and non-empty");
const status = z.enum(Object.keys(RULE_STATUSES) as [RuleStatus, ...RuleStatus[]]);
const Weight = z.int().min(1);

const Field = z.strictObject({
  /** 中文名（报告里显示）。 */
  title: z.string().min(1),
  max: z.int().min(1),
  ascii: z.boolean(),
  description: z.string().min(1),
  empty_ok: z.literal(true).optional(),
  report_only: z.literal(true).optional(),
});
const Image = z.strictObject({
  design: z.string(),
  colors: z.union([
    z.strictObject({ fixed: z.int().min(2).max(19) }),
    z.strictObject({ weights: z.record(z.string().regex(/^\d+$/), Weight) }),
  ]),
  template: z.string().min(1),
  compact_template: z.string().min(1),
});
const PromptsFile = z.strictObject({
  designs: z.record(
    z.string().regex(NAME),
    z.strictObject({
      reasoning: z.enum(["none", "low", "medium", "high"]),
      max_output_tokens: z.int().min(100).max(20_000),
      system: z.string().min(1),
      user: z.string().min(1),
      fields: z.record(z.string().regex(NAME), Field),
    }),
  ),
  images: z.strictObject({ whole: Image, sprite: Image, backdrop: Image }),
  fragments: z.record(z.string().regex(NAME), z.string().min(1)),
});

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
  /** 写进提示词 `{{bans}}` 的英文短语。 */
  en: PRINTABLE,
  /** 意思相同的词表规则：本禁令为 banned 时它们也必须是 banned，免得抽到的词画不出来。 */
  word_rules: z.array(z.string()),
});
const RulesFile = z.strictObject({ word_rules: z.array(WordRule), prompt_bans: z.array(PromptBan) });

export type WordRule = z.output<typeof WordRule>;
export type PromptBan = z.output<typeof PromptBan>;
export type DesignField = z.output<typeof Field>;

export interface Design {
  readonly key: string;
  readonly reasoning: "none" | "low" | "medium" | "high";
  readonly max_output_tokens: number;
  readonly system: string;
  readonly user: string;
  /** 输出字段，按文件顺序（即 schema 顺序）。 */
  readonly fields: readonly (DesignField & { readonly key: string })[];
}

export interface ImageConfig {
  readonly key: ImageKey;
  readonly design: string;
  readonly colors: { readonly fixed: number } | { readonly weights: readonly { colors: number; weight: number }[] };
  readonly template: string;
  readonly compact_template: string;
  readonly stream: bigint;
}

export interface CardData {
  readonly designs: ReadonlyMap<string, Design>;
  readonly images: Readonly<Record<ImageKey, ImageConfig>>;
  readonly fragments: Readonly<Record<string, string>>;
  readonly wordRules: readonly WordRule[];
  readonly promptBans: readonly PromptBan[];
  /** 生效的画面禁令（banned）的英文短语，按文件顺序。 */
  readonly bans: readonly string[];
  /** 全部数据文件内容的短哈希，记进件的属性 `vocab_version`。 */
  readonly version: string;
}

/** 随机流的域分离值：sha256 的前 64 位。 */
export const streamOf = (name: string): bigint =>
  BigInt(`0x${createHash("sha256").update(name).digest("hex").slice(0, 16)}`);

/** 模板里引用的名字（按出现顺序，可重复）。 */
export const placeholders = (template: string): string[] => [...template.matchAll(PLACEHOLDER)].map((m) => m[1] ?? "");

const duplicates = (values: readonly string[]) => [...new Set(values.filter((v, i) => values.indexOf(v) !== i))];

export interface CardInput {
  readonly cardPrompts: unknown;
  readonly contentRules: unknown;
}

/** 解析并校验全部数据；任何不合都抛错（列出全部问题）。 */
export function parseCardData(input: CardInput): CardData {
  const problems: string[] = [];
  const prompts = PromptsFile.parse(input.cardPrompts);
  const rules = RulesFile.parse(input.contentRules);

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

  // 设计
  const fragmentNames = Object.keys(prompts.fragments);
  for (const [name, text] of Object.entries(prompts.fragments))
    if (placeholders(text).length > 0) problems.push(`fragment ${name}: fragments cannot use {{...}}`);
  const designs = new Map<string, Design>();
  for (const [key, s] of Object.entries(prompts.designs)) {
    const fields = Object.entries(s.fields).map(([k, f]) => ({ key: k, ...f }));
    for (const name of [...placeholders(s.system), ...placeholders(s.user)])
      if (!(DESIGN_VARIABLES as readonly string[]).includes(name)) problems.push(`design ${key}: unknown {{${name}}}`);
    if (!placeholders(s.user).includes("words")) problems.push(`design ${key}: must use {{words}} in user`);
    if (placeholders(s.system).includes("words")) problems.push(`design ${key}: card words cannot appear in system`);
    if (!placeholders(s.system).includes("brief")) problems.push(`design ${key}: must use {{brief}} in system`);
    const title = s.fields.title;
    if (title === undefined) problems.push(`design ${key}: needs a title field`);
    else if (title.max > TITLE_MAX) problems.push(`design ${key}: title max is over ${TITLE_MAX}`);
    for (const f of fields) {
      if ([...DESIGN_VARIABLES, ...IMAGE_VARIABLES, "colors"].includes(f.key as never) || f.key in prompts.fragments)
        problems.push(`design ${key}: field ${f.key} clashes with a variable or fragment`);
    }
    designs.set(key, { key, ...s, fields });
  }
  // 生图模板
  const images = {} as Record<ImageKey, ImageConfig>;
  for (const key of IMAGE_KEYS) {
    const raw = prompts.images[key];
    const design = designs.get(raw.design);
    if (design === undefined) problems.push(`image ${key}: unknown design ${raw.design}`);
    else {
      const names = [...design.fields.map((f) => f.key), ...fragmentNames, ...IMAGE_VARIABLES];
      for (const name of placeholders([raw.template, raw.compact_template].join("\n")))
        if (!names.includes(name)) problems.push(`image ${key}: unknown {{${name}}}`);
    }
    const colors =
      "fixed" in raw.colors
        ? { fixed: raw.colors.fixed }
        : {
            weights: Object.entries(raw.colors.weights).map(([c, weight]) => {
              const n = Number(c);
              if (n < 2 || n > 19) problems.push(`image ${key}: colors ${c} is outside 2–19`);
              return { colors: n, weight };
            }),
          };
    images[key] = {
      key,
      design: raw.design,
      colors,
      template: raw.template,
      compact_template: raw.compact_template,
      stream: streamOf(`colors:${key}`),
    };
  }
  if (images.sprite.design !== images.backdrop.design)
    problems.push("images sprite and backdrop must use the same design (the split chain writes one design)");
  // 死字段：既不是名称、不只进报告、又没有任何生图模板引用
  const referenced = new Set(
    IMAGE_KEYS.flatMap((k) => placeholders([images[k].template, images[k].compact_template].join("\n"))),
  );
  for (const design of designs.values())
    for (const f of design.fields)
      if (f.key !== "title" && f.report_only !== true && !referenced.has(f.key))
        problems.push(`design ${design.key}: field ${f.key} is used by no image template`);
  for (const name of fragmentNames)
    if (!referenced.has(name)) problems.push(`fragment ${name} is used by no image template`);

  if (problems.length > 0) throw new Error(`invalid pixel-bus card data:\n${problems.join("\n")}`);
  return {
    designs,
    images,
    fragments: prompts.fragments,
    wordRules: rules.word_rules,
    promptBans: rules.prompt_bans,
    bans: rules.prompt_bans.filter((b) => b.status === "banned").map((b) => b.en),
    version: createHash("sha256")
      .update(JSON.stringify([VOCAB_VERSION, input.cardPrompts, input.contentRules]))
      .digest("hex")
      .slice(0, 12),
  };
}

const DATA = new URL("../data/", import.meta.url);
const readJson = (name: string): unknown => JSON.parse(readFileSync(new URL(name, DATA), "utf8"));

/** 读 `data/` 下的全部数据文件。 */
export function readCardInput(): CardInput {
  return {
    cardPrompts: readJson("card-prompts.json"),
    contentRules: readJson("content-rules.json"),
  };
}

/** 当前的数据（模块加载时解析一次）。 */
export const CARDS: CardData = parseCardData(readCardInput());

// 生产用的三套模板共用一份设计合同。缺少关键字段在加载时失败，勿等到付费后才发现。
for (const image of IMAGE_KEYS) {
  const definition = CARDS.designs.get(CARDS.images[image].design);
  if (!definition) throw new Error(`${image} must use the complete creative card`);
  for (const field of ["focus", "subject", "background", "palette", "design_zh"]) {
    if (!definition.fields.some((f) => f.key === field && !f.empty_ok))
      throw new Error(`${image} requires design field ${field}`);
  }
}
