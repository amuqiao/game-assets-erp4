// card-lab's rules, shared by the server and (later) a player. Pure and deterministic (ADR-0028).
import { mulberry32 } from "./random.ts";

export const ELEMENTS = ["fire", "water", "earth", "air"] as const;
export type Element = (typeof ELEMENTS)[number];

/** Chinese titles of the elements; the order here is the deck's canonical element order. */
export const ELEMENT_TITLES: Readonly<Record<Element, string>> = { fire: "火", water: "水", earth: "土", air: "风" };

/** Rarities from the most common to the rarest; the index is the rarity's rank. */
export const RARITIES = ["common", "rare", "epic", "legendary"] as const;
export type Rarity = (typeof RARITIES)[number];

export const RARITY_TITLES: Readonly<Record<Rarity, string>> = {
  common: "普通",
  rare: "稀有",
  epic: "史诗",
  legendary: "传说",
};

export const COST_MAX = 10;
export const POWER_MAX = 20;
export const TITLE_MAX = 40;
/** Cards per draw. */
export const DRAW_MAX = 5;
/** Extra synergy when lead and support share an element. */
export const SAME_ELEMENT_BONUS = 20;
/** Highest synergy: both cards at maximum power plus the bonus. */
export const SYNERGY_MAX = POWER_MAX * 2 + SAME_ELEMENT_BONUS;

export interface Card {
  readonly title: string;
  readonly element: Element;
  readonly rarity: Rarity;
  readonly cost: number;
  readonly power: number;
}

const isElement = (value: unknown): value is Element => (ELEMENTS as readonly unknown[]).includes(value);
const isRarity = (value: unknown): value is Rarity => (RARITIES as readonly unknown[]).includes(value);

/** A card read back from stored attribute values, or undefined when they do not describe a card. */
export function cardOf(values: Readonly<Record<string, unknown>>): Card | undefined {
  const { title, element, rarity, cost, power } = values;
  if (typeof title !== "string" || !isElement(element) || !isRarity(rarity)) return undefined;
  if (!Number.isSafeInteger(cost) || !Number.isSafeInteger(power)) return undefined;
  return { title, element, rarity, cost: cost as number, power: power as number };
}

function rarityFor(roll: number): Rarity {
  if (roll > 0.95) return "legendary";
  if (roll > 0.8) return "epic";
  if (roll > 0.5) return "rare";
  return "common";
}

/**
 * The cards of one draw: `count` cards from `seed`, all of `element` when given. Each card consumes exactly four
 * rolls (rarity, element, cost, power) whether or not the element is fixed, so limiting the element relabels the
 * cards of the unrestricted draw instead of reshuffling their rarity, cost and power.
 */
export function drawCards(seed: number, count: number, element?: Element): Card[] {
  const next = mulberry32(seed);
  return Array.from({ length: count }, (_, i) => {
    const rarity = rarityFor(next());
    const rolledElement = ELEMENTS[Math.floor(next() * ELEMENTS.length)] as Element;
    const cost = Math.floor(next() * (COST_MAX + 1));
    // Each rarity step adds 3 power: the base roll spans 0..11, so power tops out at 11 + 9 = 20.
    const power = Math.floor(next() * 12) + RARITIES.indexOf(rarity) * 3;
    const chosen = element ?? rolledElement;
    return { title: `${chosen}-${seed}-${i}`, element: chosen, rarity, cost, power };
  });
}

/** Score of "strongest": power minus cost. */
export const netPower = (card: { readonly power: number; readonly cost: number }): number => card.power - card.cost;

/** Candidate indexes, highest score first; equal scores keep the lower (earlier drawn) index first. */
export function rankIndexes(entries: readonly { readonly index: number; readonly score: number }[]): number[] {
  return [...entries].sort((a, b) => b.score - a.score || a.index - b.index).map((entry) => entry.index);
}

/** Synergy of a combo: both cards' power, plus a bonus when they share an element. Never above SYNERGY_MAX. */
export function synergyOf(lead: Card, support: Card): number {
  return lead.power + support.power + (lead.element === support.element ? SAME_ELEMENT_BONUS : 0);
}

/** A deck's elements: the wanted themes and the extra card's element, deduplicated, in canonical order. */
export function deckElements(themes: readonly Element[], extra: Element | null): Element[] {
  const wanted = new Set<Element>(extra === null ? themes : [...themes, extra]);
  return ELEMENTS.filter((e) => wanted.has(e));
}

// Canonical content text of each product (one line). The server's validate_content compares stored bytes to these.
export const cardText = (card: Card): string =>
  `${card.title} ${card.element} ${card.rarity} cost=${card.cost} power=${card.power}`;
export const comboText = (title: string, synergy: number): string => `${title} synergy=${synergy}`;
export const deckText = (title: string, elements: readonly Element[]): string => `${title} [${elements.join(",")}]`;

/** A combo read back from stored attribute values, or undefined. */
export function comboOf(values: Readonly<Record<string, unknown>>): { title: string; synergy: number } | undefined {
  const { title, synergy } = values;
  if (typeof title !== "string" || !Number.isSafeInteger(synergy)) return undefined;
  return { title, synergy: synergy as number };
}

/** A deck read back from stored attribute values, or undefined. */
export function deckOf(values: Readonly<Record<string, unknown>>): { title: string; elements: Element[] } | undefined {
  const { title, elements } = values;
  if (typeof title !== "string" || !Array.isArray(elements) || !elements.every(isElement)) return undefined;
  return { title, elements };
}
