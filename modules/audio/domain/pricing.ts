// The static price table and what one call cost (ADR-0042 §7, ADR-0019 §6): Lyria is priced per call, not per token, so
// the cost is the table's entry whenever a response arrived (money was spent whether or not it carried audio). Stored
// in the ledger and charged to the sending attempt. Prices change in their own commit, never mixed with other changes.
//
// Per-call list prices in USD from the Gemini API pricing page (checked 2026-12-13): Lyria 3 Clip $0.04, Lyria 3.5
// $0.08. USD micros, so the arithmetic stays in integers.

export const GEMINI_CALL_PRICES_USD_MICROS: Readonly<Record<string, number>> = {
  "lyria-3-clip-preview": 40_000,
  "lyria-3.5": 80_000,
};

/** A cost as the engine stores it (ADR-0019 §6). */
export interface CallCost {
  readonly status: "CONFIRMED" | "PENDING";
  readonly micros: Readonly<Record<string, number>>;
}

/** A free call (the fake provider): recorded in the ledger, never charged to an attempt. */
export const FREE_COST: CallCost = { status: "CONFIRMED", micros: {} };

export function isFree(cost: CallCost): boolean {
  return cost.status === "CONFIRMED" && Object.keys(cost.micros).length === 0;
}

/** The confirmed cost of one Gemini call of `model`. */
export function geminiCallCost(model: string): CallCost {
  const micros = GEMINI_CALL_PRICES_USD_MICROS[model];
  if (micros === undefined) throw new Error(`No price for Gemini model ${model}`);
  return { status: "CONFIRMED", micros: { USD: micros } };
}
