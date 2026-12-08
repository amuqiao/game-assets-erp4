// 抽卡（B2-0017 §1）：一套词库、每张候选按自己的子种子抽一张卡——主体类别与主体、取景、互动、场景、配饰、配色、颜色数。
// 所有付费出图（整张、角色层、背景）用同一张卡：同种子同卡，角色层与背景用同一个种子就配成一对。词库在
// `data/pixel-look.json`，是唯一来源，直接改；加载时严格校验，不合即启动失败。文件内容的短哈希 `version` 与角色池的版本
// 一起记进件的数据版本（`vocab_version`），改池不必改代码，也不必升链路版本。每一项用子种子的独立流抽：加一项不改已有
// 项的抽签结果。
import { createHash } from "node:crypto";
import { z } from "@erp4/sdk";
import { SplitMix64 } from "../../../../shared/random.ts";
import lookJson from "../../../data/pixel-look.json" with { type: "json" };
import { VOCAB } from "../../../vocab-data.ts";

const PRINTABLE = z
  .string()
  .regex(/^[\x20-\x7e]+$/)
  .refine((s) => s.trim() === s && s.length > 0, "must be trimmed and non-empty");
const Weight = z.int().min(1);
const pool = <T extends z.ZodType>(item: T) =>
  z.strictObject({ name: z.string().min(1), note: z.string(), items: z.array(item).min(1) });
const Phrase = z.strictObject({ en: PRINTABLE, weight: Weight });

/** 取景的键（角色件、画作属性 `framing` 的枚举）。 */
export const FRAMINGS = ["full", "half", "head", "partial"] as const;
export type Framing = (typeof FRAMINGS)[number];
export const FRAMING_TITLES: Readonly<Record<Framing, string>> = {
  full: "全身",
  half: "半身",
  head: "头部特写",
  partial: "局部探出",
};

const LookFile = z.strictObject({
  scenes: pool(Phrase),
  accessories: pool(Phrase),
  schemes: pool(Phrase),
  color_counts: pool(z.strictObject({ colors: z.int().min(2).max(19), weight: Weight })),
  framings: pool(z.strictObject({ key: z.enum(FRAMINGS), en: PRINTABLE, weight: Weight })),
  subject_kinds: pool(z.strictObject({ key: z.enum(["character", "object"]), weight: Weight })),
  objects: pool(Phrase),
  interactions: pool(z.strictObject({ en: PRINTABLE.nullable(), weight: Weight })),
});

export type LookData = z.output<typeof LookFile> & { readonly version: string };

/** 解析并校验；同一池里的项重复也算不合（列出全部问题）。 */
export function parseLookData(input: unknown): LookData {
  const data = LookFile.parse(input);
  const problems: string[] = [];
  const lists: readonly (readonly [string, readonly string[]])[] = [
    ["scenes", data.scenes.items.map((i) => i.en.toLowerCase())],
    ["accessories", data.accessories.items.map((i) => i.en.toLowerCase())],
    ["schemes", data.schemes.items.map((i) => i.en.toLowerCase())],
    ["color_counts", data.color_counts.items.map((i) => String(i.colors))],
    ["framings", data.framings.items.map((i) => i.key)],
    ["subject_kinds", data.subject_kinds.items.map((i) => i.key)],
    ["objects", data.objects.items.map((i) => i.en.toLowerCase())],
    ["interactions", data.interactions.items.map((i) => String(i.en).toLowerCase())],
  ];
  for (const [key, keys] of lists)
    for (const d of new Set(keys.filter((v, i) => keys.indexOf(v) !== i)))
      problems.push(`${key}: "${d}" is listed more than once`);
  for (const f of FRAMINGS)
    if (!data.framings.items.some((i) => i.key === f)) problems.push(`framings: "${f}" has no phrase`);
  if (problems.length > 0) throw new Error(`invalid bead-bus2 pixel look data:\n${problems.join("\n")}`);
  return { ...data, version: createHash("sha256").update(JSON.stringify(input)).digest("hex").slice(0, 12) };
}

/** 当前的数据（模块加载时解析一次）。 */
export const LOOK: LookData = parseLookData(lookJson);

/** 按权重抽一项：抽一张 [0, 总权重) 的票，按文件顺序落到哪项算哪项。 */
export function weighted<T extends { readonly weight: number }>(rng: SplitMix64, items: readonly T[]): T {
  let ticket = rng.below(items.reduce((sum, i) => sum + i.weight, 0));
  const picked = items.find((i) => {
    ticket -= i.weight;
    return ticket < 0;
  });
  if (picked === undefined) throw new Error("weighted draw fell outside the weights");
  return picked;
}

/** 一张卡：主体（英文）与类别、取景（键与提示词）、互动（null 为无）、场景、配饰、配色、颜色数。 */
export interface Card {
  readonly subject: string;
  readonly subject_kind: "character" | "object";
  readonly framing: Framing;
  readonly framing_en: string;
  readonly interaction: string | null;
  readonly scene: string;
  readonly accessory: string;
  readonly scheme: string;
  readonly colors: number;
}

/** 卡的覆盖项：手写主体（视为角色）、指定取景、指定颜色数。 */
export interface CardOverrides {
  readonly subject_en?: string | undefined;
  readonly framing?: Framing | undefined;
  readonly colors?: number | undefined;
}

// 各项的独立流：场景、配饰、配色沿用最早的一条流（顺序不变）；后加的项各用一条。
const COLOR_STREAM = 0x636f6c6f72n;
const SUBJECT_STREAM = 0x7375626an;
const FRAMING_STREAM = 0x6672616dn;
const INTERACTION_STREAM = 0x696e7472n;

/** 角色池里可抽的词（被禁的词不在内），按池与词的文件顺序。 */
function characterWords(): readonly string[] {
  const words = VOCAB.characterPools.flatMap((p) => p.available);
  if (words.length === 0) throw new Error("no character word is available");
  return words;
}

/** 按子种子抽一张卡（同种子同卡）。 */
export function drawCard(seed: bigint, overrides: CardOverrides = {}, data: LookData = LOOK): Card {
  const rng = new SplitMix64(seed);
  const scene = weighted(rng, data.scenes.items).en;
  const accessory = weighted(rng, data.accessories.items).en;
  const scheme = weighted(rng, data.schemes.items).en;
  const subjectRng = new SplitMix64(seed ^ SUBJECT_STREAM);
  const kind = weighted(subjectRng, data.subject_kinds.items).key;
  const words = kind === "character" ? characterWords() : data.objects.items.map((i) => i.en);
  const drawnSubject = words[subjectRng.below(words.length)] as string;
  const framingItem =
    overrides.framing === undefined
      ? weighted(new SplitMix64(seed ^ FRAMING_STREAM), data.framings.items)
      : (data.framings.items.find((i) => i.key === overrides.framing) as (typeof data.framings.items)[number]);
  const handSubject = overrides.subject_en?.trim();
  return {
    subject: handSubject ?? drawnSubject,
    subject_kind: handSubject === undefined ? kind : "character",
    framing: framingItem.key,
    framing_en: framingItem.en,
    interaction: weighted(new SplitMix64(seed ^ INTERACTION_STREAM), data.interactions.items).en,
    scene,
    accessory,
    scheme,
    colors: overrides.colors ?? weighted(new SplitMix64(seed ^ COLOR_STREAM), data.color_counts.items).colors,
  };
}
