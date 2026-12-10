// 抽卡（B2-0005 §1.3）：每个签一条独立的随机流 SplitMix64(子种子 ⊕ h("slot:" + 签))，加、删、调序一个签不改其他签的
// 抽签结果。一个签先在「无」与各池之间按权重抽，抽到池再在池里均匀抽一个词；被禁的词与没有可用词的池不参与。
// 覆盖：`card` 直接给某些签的词（null 即无），`pools` 限定某些签只在这些池里抽且不抽「无」。
import { SplitMix64 } from "../../shared/core/random.ts";
import { CARD_MAX, type CardData, type ImageKey, type Slot } from "./data.ts";

/** 每张候选的子种子：同一个根种子在任何链路里给出同样的序列（角色层与背景同种子即同卡）。 */
export function candidateSeeds(seed: number, count: number): bigint[] {
  const rng = new SplitMix64(BigInt(seed));
  return Array.from({ length: count }, () => rng.next());
}

/** 单张的抽卡种子：任务种子的第一个子种子（单张与分开出图同种子抽到同一张卡）。 */
export const cardSeed = (seed: number): bigint => candidateSeeds(seed, 1)[0] as bigint;

/** 手写的词记录的池名。 */
export const HAND_POOL = "手写";

/** 卡上的一项：签、级、值（null 为无）与来自哪个池（无为 null，覆盖为「手写」）。 */
export interface CardEntry {
  readonly slot: string;
  readonly tier: string;
  readonly value: string | null;
  readonly pool: string | null;
}
export type Card = readonly CardEntry[];

export interface CardOverrides {
  readonly card?: Readonly<Record<string, string | null | undefined>> | undefined;
  readonly pools?: Readonly<Record<string, readonly string[] | undefined>> | undefined;
}

/** 某个签没有可抽的词（又不能抽「无」）。 */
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

function drawSlot(data: CardData, slot: Slot, seed: bigint, only: readonly string[] | undefined): CardEntry {
  const rng = new SplitMix64(seed ^ slot.stream);
  const pools = slot.pools.filter(
    (p) => (only === undefined || only.includes(p.key)) && (data.pools.get(p.key)?.available.length ?? 0) > 0,
  );
  const none = only === undefined && slot.none_weight > 0 ? [{ key: null, weight: slot.none_weight }] : [];
  const options: { key: string | null; weight: number }[] = [...none, ...pools];
  if (options.length === 0) throw new NoWordsError(slot.key);
  const picked = weighted(rng, options);
  if (picked.key === null) return { slot: slot.key, tier: slot.tier, value: null, pool: null };
  const words = data.pools.get(picked.key)?.available as readonly string[];
  return { slot: slot.key, tier: slot.tier, value: words[rng.below(words.length)] as string, pool: picked.key };
}

/** 按子种子抽一张卡（同数据、同覆盖、同种子同卡）；覆盖了的签不抽。 */
export function drawCard(data: CardData, seed: bigint, overrides: CardOverrides = {}): Card {
  return data.slots.map((slot) => {
    const given = overrides.card?.[slot.key];
    if (given !== undefined)
      return { slot: slot.key, tier: slot.tier, value: given, pool: given === null ? null : HAND_POOL };
    return drawSlot(data, slot, seed, overrides.pools?.[slot.key]);
  });
}

/** 卡的完整覆盖（每个签都给）：组合 Job 把同一张卡转给子 Job 用。 */
export const cardOverride = (card: Card): Record<string, string | null> =>
  Object.fromEntries(card.map((e) => [e.slot, e.value]));

/** 属性 `card`：非空的签按顺序写成 `签=词;`。 */
export function cardString(card: Card): string {
  const s = card.map((e) => (e.value === null ? "" : `${e.slot}=${e.value};`)).join("");
  if (s.length > CARD_MAX) throw new Error(`card is ${s.length} characters, over ${CARD_MAX}`);
  return s;
}

/** 卡的题材：`names_item` 签的值。 */
export function subjectOf(data: CardData, card: Card): string {
  const slot = data.slots.find((s) => s.names_item) as Slot;
  const value = card.find((e) => e.slot === slot.key)?.value;
  if (value === undefined || value === null) throw new Error(`card has no ${slot.key}`);
  return value;
}

/** 颜色数：参数优先；否则固定值，或按出图自己的流加权抽。 */
export function imageColors(data: CardData, image: ImageKey, seed: bigint, given?: number): number {
  if (given !== undefined) return given;
  const { colors, stream } = data.images[image];
  return "fixed" in colors ? colors.fixed : weighted(new SplitMix64(seed ^ stream), colors.weights).colors;
}
