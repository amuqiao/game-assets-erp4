// Server-only: card-lab's content bytes. Every product's content is one UTF-8 text line (text/plain): the items carry
// no structure beyond their attributes, so plain text is enough and JSON would add nothing.
import { type Card, cardOf, cardText, comboOf, comboText, deckOf, deckText } from "../shared/index.ts";

export const TEXT_MEDIA_TYPE = "text/plain";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8");

export function textFile(line: string): { bytes: Uint8Array; media_type: string } {
  return { bytes: encoder.encode(line), media_type: TEXT_MEDIA_TYPE };
}

function check(content: Uint8Array, expected: string | undefined, what: string): readonly string[] {
  if (expected === undefined) return [`attributes do not describe a ${what}`];
  const actual = decoder.decode(content);
  return actual === expected ? [] : [`content "${actual}" does not match the attributes (expected "${expected}")`];
}

type Values = Readonly<Record<string, unknown>>;

export function validateCardContent(content: Uint8Array, attributes: Values): readonly string[] {
  const card = cardOf(attributes);
  return check(content, card && cardText(card), "card");
}

export function validateComboContent(content: Uint8Array, attributes: Values): readonly string[] {
  const combo = comboOf(attributes);
  return check(content, combo && comboText(combo.title, combo.synergy), "combo");
}

export function validateDeckContent(content: Uint8Array, attributes: Values): readonly string[] {
  const deck = deckOf(attributes);
  return check(content, deck && deckText(deck.title, deck.elements), "deck");
}

/** The card a source item holds; a source of the wrong product is a platform invariant breach, so it throws. */
export function cardFromInput(role: string, attributes: Values): Card {
  const card = cardOf(attributes);
  if (card === undefined) throw new Error(`Input "${role}" is not a card`);
  return card;
}
