import { createHash } from "node:crypto";
import { z } from "@erp4/sdk";
import { SplitMix64 } from "../../shared/core/random.ts";
import { type CardData, type ImageKey, streamOf } from "./data.ts";
import { type Brief, bannedWords, contains, DIRECTIONS, SUBJECT_WEIGHTS } from "./params.ts";
import { Category, VOCAB_VERSION, VOCABULARY, type VocabularyTerm } from "./vocabulary.ts";
/** 每张候选的子种子：同一个根种子在任何链路里给出同样的序列。 */
export function candidateSeeds(seed: number, count: number): bigint[] {
  const rng = new SplitMix64(BigInt(seed));
  return Array.from({ length: count }, () => rng.next());
}

/** 单张的抽卡种子：任务种子的第一个子种子。 */
export const cardSeed = (seed: number): bigint => candidateSeeds(seed, 1)[0] as bigint;

/** 约束范围内没有可用词条。 */
export class NoWordsError extends Error {
  readonly slot: string;
  constructor(slot: string) {
    super(`slot ${slot} has no available word`);
    this.slot = slot;
  }
}

/** 按权重抽一项：抽一张 [0, 总权重) 的票，按顺序落到哪项算哪项。 */
export function weighted<T extends { readonly weight: number }>(rng: SplitMix64, items: readonly T[]): T {
  let ticket = rng.below(items.reduce((sum, i) => sum + i.weight, 0));
  const picked = items.find((i) => {
    ticket -= i.weight;
    return ticket < 0;
  });
  if (picked === undefined) throw new Error("weighted draw fell outside the weights");
  return picked;
}

/** 颜色数：参数优先；否则固定值，或按出图自己的流加权抽。 */
export function imageColors(data: CardData, image: ImageKey, seed: bigint, given?: number): number {
  if (given !== undefined) return given;
  const { colors, stream } = data.images[image];
  return "fixed" in colors ? colors.fixed : weighted(new SplitMix64(seed ^ stream), colors.weights).colors;
}

const AUXILIARY = { scene: 3, activity: 3, object: 2, food: 1, vehicle: 1 } as const;
const version = createHash("sha256")
  .update(JSON.stringify([1, VOCAB_VERSION, SUBJECT_WEIGHTS, AUXILIARY, Object.keys(DIRECTIONS), bannedWords]))
  .digest("hex")
  .slice(0, 16);
const Origin = z.strictObject({
  id: z.string(),
  name: z.string(),
  zh: z.string().nullable(),
  category: Category,
  sources: z.array(z.string()).min(1),
});
export const Ingredients = z.strictObject({
  seed: z.int().min(0).max(4294967295),
  vocab_version: z.string().regex(/^[0-9a-f]{16}$/),
  snapshot: z.string(),
  strategy: z.enum(["free", "guided", "collision"]),
  direction: z.enum(["natural", "personify", "contrast"]).nullable(),
  subject: z.string().min(1).max(60),
  inspirations: z.array(z.string()).max(2),
  required: z.array(z.string()).max(3),
  excluded: z.array(z.string()).max(3),
  origins: z.array(Origin).max(3),
});
export type Ingredients = z.output<typeof Ingredients>;
const available = VOCABULARY.filter((t) => !bannedWords.some((w) => contains(t.name, w)));
/** 主体与灵感使用独立随机流。手填词先占位避免重复，未记录词库来源的输入来自人工。 */
export function drawIngredients(seed: number, b: Brief = {}): Ingredients {
  const rng = (role: string) => new SplitMix64(cardSeed(seed) ^ streamOf(role));
  const origins: VocabularyTerm[] = [];
  const excluded = b.excluded ?? [],
    required = b.required ?? [];
  const taken = new Set([...(b.inspirations ?? []), ...required].map((w) => w.toLowerCase()));
  const pick = (role: string, weights: Readonly<Record<string, number>>) => {
    const candidates = Object.entries(weights)
      .map(([category, weight]) => ({
        weight,
        terms: available.filter(
          (t) =>
            t.category === category &&
            !taken.has(t.name.toLowerCase()) &&
            !excluded.some((word) => contains(t.name, word)),
        ),
      }))
      .filter((g) => g.terms.length);
    if (!candidates.length) throw new NoWordsError(role);
    const { terms } = weighted(rng(role + ":category"), candidates);
    const term = terms[rng(role + ":term").below(terms.length)] as VocabularyTerm;
    origins.push(term);
    taken.add(term.name.toLowerCase());
    return term.name;
  };
  const subject = b.subject ?? pick("subject", b.category ? { [b.category]: 1 } : SUBJECT_WEIGHTS);
  taken.add(subject.toLowerCase());
  const strategy = b.strategy ?? "guided";
  const direction =
    strategy === "guided"
      ? (b.direction ?? Object.keys(DIRECTIONS)[rng("direction").below(Object.keys(DIRECTIONS).length)])
      : null;
  const inspirations =
    strategy === "collision" ? (b.inspirations ?? [pick("idea:1", AUXILIARY), pick("idea:2", AUXILIARY)]) : [];
  return Ingredients.parse({
    seed,
    strategy,
    subject,
    direction,
    inspirations,
    required,
    excluded,
    origins,
    vocab_version: version,
    snapshot: VOCAB_VERSION,
  });
}
