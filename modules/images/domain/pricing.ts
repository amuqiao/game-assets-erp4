// The static price table and what one call cost (ADR-0019 §6): computed from the provider's usage, stored in the ledger
// and charged to the sending attempt. Prices change in their own commit, never mixed with other changes.
//
// OpenAI list prices for the dictionary's models (Standard processing), USD per million tokens, taken from the model
// pages (gpt-image-2.5-flare, gpt-image-2.5-sunburst; checked 2026-11-24, the same table ERP3 used). USD per million
// tokens is exactly USD micros per token, so the arithmetic stays in integers.

export interface TokenPrice {
  /** USD micros per text input token (the prompt). */
  readonly textInput: number;
  /** USD micros per image input token (reference images; none for plain generation). */
  readonly imageInput: number;
  /** USD micros per image output token. */
  readonly output: number;
}

export const OPENAI_PRICES: Readonly<Record<string, TokenPrice>> = {
  "gpt-image-2.5-flare": { textInput: 5, imageInput: 8, output: 30 },
  "gpt-image-2.5-sunburst": { textInput: 5, imageInput: 8, output: 30 },
};

/** Token usage as the provider reports it, split by kind of input. */
export interface TokenUsage {
  readonly input_text_tokens: number;
  readonly input_image_tokens: number;
  readonly output_tokens: number;
}

/** A cost as the engine stores it (ADR-0019 §6). */
export interface CallCost {
  readonly status: "CONFIRMED" | "PENDING";
  readonly micros: Readonly<Record<string, number>>;
}

/** Spending is known to have happened but its amount is not (no usage in the response). */
export const PENDING_COST: CallCost = { status: "PENDING", micros: {} };

/** A free call (the fake provider): recorded in the ledger, never charged to an attempt. */
export const FREE_COST: CallCost = { status: "CONFIRMED", micros: {} };

export function isFree(cost: CallCost): boolean {
  return cost.status === "CONFIRMED" && Object.keys(cost.micros).length === 0;
}

/** The confirmed USD cost of `usage` at `price`; PENDING without usage. */
export function tokenCost(usage: TokenUsage | null, price: TokenPrice): CallCost {
  if (usage === null) return PENDING_COST;
  const micros =
    usage.input_text_tokens * price.textInput +
    usage.input_image_tokens * price.imageInput +
    usage.output_tokens * price.output;
  return { status: "CONFIRMED", micros: { USD: micros } };
}

export function openaiPrice(model: string): TokenPrice {
  const price = OPENAI_PRICES[model];
  if (price === undefined) throw new Error(`No price for OpenAI model ${model}`);
  return price;
}
