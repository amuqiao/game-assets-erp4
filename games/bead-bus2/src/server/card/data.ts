// 卡池与写故事的数据（B2-0005 §1）：都在 `data/`，是唯一来源，直接改，运行时现算，不经生成脚本。
//   pools/*.txt         词表：一个池一个文件，一行一个词，文件头写来源与许可
//   card-pools.json     卡池结构：级、签、每个签引用哪些词表、池权重、「无」的权重
//   card-prompts.json   写故事的配置、生图模板与片段、各出图的颜色数
//   content-rules.json  词表规则（banned 的规则下的词抽不到，按词在所有词表里匹配）与画面禁令
// 代码不认识任何签、池与主题：只读取、严格校验、抽签与填空。加载时不合即启动失败，列出全部问题。
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { z } from "@erp4/sdk";

export const RULE_STATUSES = { banned: "禁用", allowed: "可用", pending: "待定" } as const;
export type RuleStatus = keyof typeof RULE_STATUSES;

/** 词的长度上限（覆盖卡里的词同此）。 */
export const WORD_MAX = 60;
/** 属性 `card` 的长度上限。 */
export const CARD_MAX = 1_000;
/** 三种出图的模板（代码按这三个键取）。 */
export const IMAGE_KEYS = ["whole", "sprite", "backdrop"] as const;
export type ImageKey = (typeof IMAGE_KEYS)[number];
/** `art_generate` 用的故事配置与它必须写的字段（对应画作的同名属性）。 */
export const ILLUSTRATION = "illustration";
export const ILLUSTRATION_FIELDS = { title: 20, story_zh: 100, subject_en: 180, scene_en: 300 } as const;
/** 写故事模板可用的变量；`colors` 只给 `illustration`（写之前已定 P）。 */
export const STORY_VARIABLES = ["words", "width", "height", "composition", "brief", "bans"] as const;
/** 生图模板可用的变量。 */
export const IMAGE_VARIABLES = ["colors", "bans", "grid"] as const;
/** 件的名称上限（故事字段 `title` 的 `max` 不得超过）。 */
const TITLE_MAX = 20;

const NAME = /^[a-z][a-z0-9_]*$/;
const POOL_KEY = /^[a-z][a-z0-9-]*$/;
const PLACEHOLDER = /\{\{([^{}]*)\}\}/g;
const PRINTABLE = z
  .string()
  .regex(/^[\x20-\x7e]+$/)
  .refine((s) => s.trim() === s && s.length > 0, "must be trimmed and non-empty");
const status = z.enum(Object.keys(RULE_STATUSES) as [RuleStatus, ...RuleStatus[]]);
const Weight = z.int().min(1);

const PoolsFile = z.strictObject({
  tiers: z.array(z.strictObject({ key: z.string().regex(NAME), title: z.string().min(1) })).min(1),
  slots: z
    .array(
      z.strictObject({
        key: z.string().regex(NAME),
        tier: z.string(),
        title: z.string().min(1),
        names_item: z.literal(true).optional(),
        none_weight: Weight.optional(),
        pools: z.record(z.string().regex(POOL_KEY), Weight),
      }),
    )
    .min(1),
});

const Field = z.strictObject({
  max: z.int().min(1),
  ascii: z.boolean(),
  description: z.string().min(1),
  empty_ok: z.literal(true).optional(),
  report_only: z.literal(true).optional(),
});
const Image = z.strictObject({
  story: z.string(),
  colors: z.union([
    z.strictObject({ fixed: z.int().min(2).max(19) }),
    z.strictObject({ weights: z.record(z.string().regex(/^\d+$/), Weight) }),
  ]),
  template: z.string().min(1),
});
const PromptsFile = z.strictObject({
  stories: z.record(
    z.string().regex(NAME),
    z.strictObject({
      reasoning: z.enum(["none", "low", "medium", "high"]),
      max_output_tokens: z.int().min(100).max(20_000),
      slots: z.array(z.string()).min(1).nullable(),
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
export type StoryField = z.output<typeof Field>;

/** 一个词表：全部词与可抽的词（不在任何 banned 词表规则下）。 */
export interface Pool {
  readonly key: string;
  /** 中文名（工作台选池时显示）。 */
  readonly title: string;
  readonly source: string;
  readonly license: string;
  readonly words: readonly string[];
  readonly available: readonly string[];
}

export interface Slot {
  readonly key: string;
  readonly tier: string;
  readonly title: string;
  readonly names_item: boolean;
  /** 抽到「无」的权重；0 即必有值。 */
  readonly none_weight: number;
  readonly pools: readonly { readonly key: string; readonly weight: number }[];
  /** 这个签的随机流的域分离值。 */
  readonly stream: bigint;
}

export interface Story {
  readonly key: string;
  readonly reasoning: "none" | "low" | "medium" | "high";
  readonly max_output_tokens: number;
  /** 交给模型的签；null 即全部。 */
  readonly slots: readonly string[] | null;
  readonly system: string;
  readonly user: string;
  /** 输出字段，按文件顺序（即 schema 顺序）。 */
  readonly fields: readonly (StoryField & { readonly key: string })[];
}

export interface ImageConfig {
  readonly key: ImageKey;
  readonly story: string;
  readonly colors: { readonly fixed: number } | { readonly weights: readonly { colors: number; weight: number }[] };
  readonly template: string;
  readonly stream: bigint;
}

export interface CardData {
  readonly tiers: readonly { readonly key: string; readonly title: string }[];
  readonly slots: readonly Slot[];
  readonly pools: ReadonlyMap<string, Pool>;
  readonly stories: ReadonlyMap<string, Story>;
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

/** 解析一个词表文件；格式不合的行逐条报出（文件与行号）。 */
export function parsePoolFile(key: string, text: string, problems: string[]): Omit<Pool, "available"> {
  const head: Record<string, string> = {};
  const words: string[] = [];
  for (const [i, raw] of text.split("\n").entries()) {
    const line = raw.replace(/\r$/, "");
    const where = `pools/${key}.txt:${i + 1}`;
    if (line.trim() === "") continue;
    if (line.startsWith("#")) {
      const m = /^# (title|source|license|note): (.+)$/.exec(line);
      if (m === null) problems.push(`${where}: comment must be "# title|source|license|note: <text>"`);
      else if (words.length > 0) problems.push(`${where}: header lines must come before the words`);
      else head[m[1] as string] = (m[2] as string).trim();
      continue;
    }
    if (!/^[\x20-\x7e]+$/.test(line) || line.trim() !== line) problems.push(`${where}: "${line}" is not trimmed ASCII`);
    else if (line.length > WORD_MAX) problems.push(`${where}: "${line}" is longer than ${WORD_MAX}`);
    else if (/[;=]/.test(line)) problems.push(`${where}: "${line}" contains ";" or "="`);
    words.push(line);
  }
  for (const d of duplicates(words.map((w) => w.toLowerCase())))
    problems.push(`pools/${key}.txt: "${d}" is listed more than once`);
  if (head.title === undefined || head.source === undefined || head.license === undefined)
    problems.push(`pools/${key}.txt: header needs "# title:", "# source:" and "# license:"`);
  if (words.length === 0) problems.push(`pools/${key}.txt: has no word`);
  return { key, title: head.title ?? "", source: head.source ?? "", license: head.license ?? "", words };
}

/** 一份数据的原始输入：词表文件（key → 文本）与三个 JSON。 */
export interface CardInput {
  readonly pools: Readonly<Record<string, string>>;
  readonly cardPools: unknown;
  readonly cardPrompts: unknown;
  readonly contentRules: unknown;
}

/** 解析并校验全部数据；任何不合都抛错（列出全部问题）。 */
export function parseCardData(input: CardInput): CardData {
  const problems: string[] = [];
  const structure = PoolsFile.parse(input.cardPools);
  const prompts = PromptsFile.parse(input.cardPrompts);
  const rules = RulesFile.parse(input.contentRules);

  const rawPools = Object.entries(input.pools).map(([key, text]) => {
    if (!POOL_KEY.test(key)) problems.push(`pools/${key}.txt: file name must be lowercase letters, digits and "-"`);
    return parsePoolFile(key, text, problems);
  });
  const banned = new Set(
    rules.word_rules.filter((r) => r.status === "banned").flatMap((r) => r.words.map((w) => w.toLowerCase())),
  );
  const pools = new Map(
    rawPools.map((p) => [p.key, { ...p, available: p.words.filter((w) => !banned.has(w.toLowerCase())) }]),
  );

  // 级与签
  const tierKeys = structure.tiers.map((t) => t.key);
  for (const d of duplicates(tierKeys)) problems.push(`tier ${d} is repeated`);
  for (const d of duplicates(structure.slots.map((s) => s.key))) problems.push(`slot ${d} is repeated`);
  const naming = structure.slots.filter((s) => s.names_item === true);
  if (naming.length !== 1) problems.push(`exactly one slot must have names_item, found ${naming.length}`);
  const used = new Set<string>();
  for (const s of structure.slots) {
    if (!tierKeys.includes(s.tier)) problems.push(`slot ${s.key}: unknown tier ${s.tier}`);
    if (s.names_item === true && s.none_weight !== undefined) problems.push(`slot ${s.key}: names_item cannot be none`);
    if (Object.keys(s.pools).length === 0) problems.push(`slot ${s.key}: has no pool`);
    for (const key of Object.keys(s.pools)) {
      used.add(key);
      if (!pools.has(key)) problems.push(`slot ${s.key}: unknown pool ${key}`);
    }
  }
  for (const key of pools.keys()) if (!used.has(key)) problems.push(`pools/${key}.txt: no slot uses it`);
  const longest = structure.slots.reduce((sum, s) => {
    const words = Object.keys(s.pools).flatMap((k) => pools.get(k)?.words ?? []);
    return sum + s.key.length + 2 + Math.max(0, ...words.map((w) => w.length));
  }, 0);
  if (longest > CARD_MAX) problems.push(`the longest possible card is ${longest} characters, over ${CARD_MAX}`);

  // 内容规则
  const allWords = new Set([...pools.values()].flatMap((p) => p.words.map((w) => w.toLowerCase())));
  for (const d of duplicates(rules.word_rules.map((r) => r.id))) problems.push(`word rule id ${d} is repeated`);
  for (const rule of rules.word_rules) {
    for (const d of duplicates(rule.words.map((w) => w.toLowerCase())))
      problems.push(`word rule ${rule.id}: "${d}" is listed more than once`);
    for (const word of rule.words)
      if (!allWords.has(word.toLowerCase())) problems.push(`word rule ${rule.id}: "${word}" is not in any pool`);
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

  // 故事
  const slotKeys = structure.slots.map((s) => s.key);
  const fragmentNames = Object.keys(prompts.fragments);
  for (const [name, text] of Object.entries(prompts.fragments))
    if (placeholders(text).length > 0) problems.push(`fragment ${name}: fragments cannot use {{...}}`);
  const stories = new Map<string, Story>();
  for (const [key, s] of Object.entries(prompts.stories)) {
    const fields = Object.entries(s.fields).map(([k, f]) => ({ key: k, ...f }));
    const allowed: string[] = [...STORY_VARIABLES, ...(key === ILLUSTRATION ? ["colors"] : [])];
    for (const name of [...placeholders(s.system), ...placeholders(s.user)])
      if (!allowed.includes(name)) problems.push(`story ${key}: unknown {{${name}}}`);
    for (const need of ["words", "brief"])
      if (!placeholders(`${s.system}${s.user}`).includes(need)) problems.push(`story ${key}: must use {{${need}}}`);
    for (const slot of s.slots ?? []) if (!slotKeys.includes(slot)) problems.push(`story ${key}: unknown slot ${slot}`);
    const title = s.fields.title;
    if (title === undefined) problems.push(`story ${key}: needs a title field`);
    else if (title.max > TITLE_MAX) problems.push(`story ${key}: title max is over ${TITLE_MAX}`);
    for (const f of fields) {
      if ([...STORY_VARIABLES, ...IMAGE_VARIABLES, "colors"].includes(f.key as never) || f.key in prompts.fragments)
        problems.push(`story ${key}: field ${f.key} clashes with a variable or fragment`);
    }
    stories.set(key, { key, ...s, fields });
  }
  const illustration = prompts.stories[ILLUSTRATION];
  if (illustration === undefined) problems.push(`story ${ILLUSTRATION} is missing`);
  else
    for (const [name, max] of Object.entries(ILLUSTRATION_FIELDS)) {
      const f = illustration.fields[name];
      if (f === undefined) problems.push(`story ${ILLUSTRATION}: needs field ${name}`);
      else if (f.max > max) problems.push(`story ${ILLUSTRATION}: ${name} max is over ${max}`);
    }

  // 生图模板
  const images = {} as Record<ImageKey, ImageConfig>;
  for (const key of IMAGE_KEYS) {
    const raw = prompts.images[key];
    const story = stories.get(raw.story);
    if (story === undefined) problems.push(`image ${key}: unknown story ${raw.story}`);
    else {
      const names = [...story.fields.map((f) => f.key), ...fragmentNames, ...IMAGE_VARIABLES];
      for (const name of placeholders(raw.template))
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
    images[key] = { key, story: raw.story, colors, template: raw.template, stream: streamOf(`colors:${key}`) };
  }
  if (images.sprite.story !== images.backdrop.story)
    problems.push("images sprite and backdrop must use the same story (the split chain writes one story)");
  // 死字段：既不是名称、不只进报告、又没有任何生图模板引用（illustration 的字段由代码使用）
  const referenced = new Set(IMAGE_KEYS.flatMap((k) => placeholders(images[k].template)));
  for (const story of stories.values())
    if (story.key !== ILLUSTRATION)
      for (const f of story.fields)
        if (f.key !== "title" && f.report_only !== true && !referenced.has(f.key))
          problems.push(`story ${story.key}: field ${f.key} is used by no image template`);
  for (const name of fragmentNames)
    if (!referenced.has(name)) problems.push(`fragment ${name} is used by no image template`);

  if (problems.length > 0) throw new Error(`invalid bead-bus2 card data:\n${problems.join("\n")}`);
  return {
    tiers: structure.tiers,
    slots: structure.slots.map((s) => ({
      key: s.key,
      tier: s.tier,
      title: s.title,
      names_item: s.names_item === true,
      none_weight: s.none_weight ?? 0,
      pools: Object.entries(s.pools).map(([key, weight]) => ({ key, weight })),
      stream: streamOf(`slot:${s.key}`),
    })),
    pools,
    stories,
    images,
    fragments: prompts.fragments,
    wordRules: rules.word_rules,
    promptBans: rules.prompt_bans,
    bans: rules.prompt_bans.filter((b) => b.status === "banned").map((b) => b.en),
    version: createHash("sha256")
      .update(
        JSON.stringify([Object.entries(input.pools).sort(), input.cardPools, input.cardPrompts, input.contentRules]),
      )
      .digest("hex")
      .slice(0, 12),
  };
}

const DATA = new URL("../data/", import.meta.url);
const readJson = (name: string): unknown => JSON.parse(readFileSync(new URL(name, DATA), "utf8"));

/** 读 `data/` 下的全部数据文件。 */
export function readCardInput(): CardInput {
  const dir = new URL("pools/", DATA);
  const files = readdirSync(dir).filter((f) => f.endsWith(".txt"));
  return {
    pools: Object.fromEntries(files.map((f) => [f.slice(0, -4), readFileSync(new URL(f, dir), "utf8")])),
    cardPools: readJson("card-pools.json"),
    cardPrompts: readJson("card-prompts.json"),
    contentRules: readJson("content-rules.json"),
  };
}

/** 当前的数据（模块加载时解析一次）。 */
export const CARDS: CardData = parseCardData(readCardInput());
