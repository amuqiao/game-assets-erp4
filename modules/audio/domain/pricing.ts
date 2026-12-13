// The static price table and what one call cost (ADR-0042 §7, ADR-0019 §6): Lyria is priced per call (the cost is the
// table's entry whenever a response arrived: money was spent whether or not it carried audio), Gemini TTS per token like
// the images (`tokenCost` of `modules/images/domain/pricing.ts`; without usage the cost is PENDING). Stored in the
// ledger and charged to the sending attempt. Entries carry the date they take effect (the TTS prices double in 2027), the
// one in force is chosen by the call's time. Prices change in their own commit, never mixed with other changes.
//
// List prices in USD from the Gemini API pricing page (checked 2026-12-13): Lyria 3 Clip $0.04, Lyria 3.5 and Lyria 3 Pro
// $0.08 per call; `gemini-3.8-flash-tts` $0.50 per 1M text input tokens and $9.00 per 1M audio output tokens (2026),
// doubled from 2027. USD per million tokens is USD micros per token; the total is rounded to whole micros.

/** A price per call, in USD micros. */
export interface CallPrice {
  readonly kind: "CALL";
  readonly usd_micros: number;
}

/** A price per token, in USD micros per token (= USD per million tokens). */
export interface TokenPrice {
  readonly kind: "TOKEN";
  readonly text_input: number;
  readonly audio_output: number;
}

export type Price = CallPrice | TokenPrice;

/** A price and the day it takes effect (UTC, `YYYY-MM-DD`). */
export interface PriceEntry {
  readonly from: string;
  readonly price: Price;
}

const call = (usd_micros: number): CallPrice => ({ kind: "CALL", usd_micros });

/** Per model, oldest first; the first entry's date is when the price was first checked. */
export const GEMINI_PRICES: Readonly<Record<string, readonly PriceEntry[]>> = {
  "lyria-3-clip-preview": [{ from: "2026-12-13", price: call(40_000) }],
  "lyria-3.5": [{ from: "2026-12-13", price: call(80_000) }],
  "lyria-3-pro-preview": [{ from: "2026-12-13", price: call(80_000) }],
  "gemini-3.8-flash-tts": [
    { from: "2026-12-13", price: { kind: "TOKEN", text_input: 0.5, audio_output: 9 } },
    { from: "2027-01-01", price: { kind: "TOKEN", text_input: 1, audio_output: 18 } },
  ],
};

/** The price of `model` in force at `at`; throws when none is (a model without a price never reaches the dictionary). */
export function priceAt(model: string, at: Date): Price {
  const day = at.toISOString().slice(0, 10);
  const entries = GEMINI_PRICES[model] ?? [];
  const entry = entries.filter((e) => e.from <= day).at(-1);
  if (entry === undefined) throw new Error(`No price for Gemini model ${model} on ${day}`);
  return entry.price;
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

/** Token usage as the provider reports it. */
export interface TokenUsage {
  readonly input_text_tokens: number;
  readonly output_audio_tokens: number;
}

/** The confirmed USD cost of `usage` at `price`; PENDING without usage. */
export function tokenCost(usage: TokenUsage | null, price: TokenPrice): CallCost {
  if (usage === null) return PENDING_COST;
  const micros = usage.input_text_tokens * price.text_input + usage.output_audio_tokens * price.audio_output;
  return { status: "CONFIRMED", micros: { USD: Math.round(micros) } };
}

/** The cost of one Gemini call of `model` made at `at`; token-priced models need the response's usage. */
export function geminiCost(model: string, at: Date, usage: TokenUsage | null): CallCost {
  const price = priceAt(model, at);
  if (price.kind === "CALL") return { status: "CONFIRMED", micros: { USD: price.usd_micros } };
  return tokenCost(usage, price);
}
