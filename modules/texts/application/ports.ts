// Ports of the texts module: the settings store infrastructure implements (SQL lives there only), the provider
// adapters and what they exchange. No ledger: the first version is not charged (ADR-0019 §10).
import type { Tx } from "@erp4/platform";
import type { ReasoningEffort, TextProviderId } from "../domain/models.ts";

export interface SettingsRecord {
  readonly game_id: string;
  readonly provider: TextProviderId;
  readonly default_model: string;
  readonly revision: number;
}

export interface SettingsStore {
  get(tx: Tx, gameId: string): Promise<SettingsRecord | undefined>;
  /** Serialises writers of one game's setting (also the first one, which has no row to lock yet). */
  lockForWrite(tx: Tx, gameId: string): Promise<SettingsRecord | undefined>;
  save(tx: Tx, record: SettingsRecord, now: Date): Promise<void>;
}

export interface TextMessage {
  readonly role: "system" | "user";
  readonly content: string;
}

/** What the caller wants back: free text, or JSON shaped by a JSON Schema (strict structured output). */
export type TextOutputFormat =
  | { readonly kind: "TEXT" }
  | { readonly kind: "JSON"; readonly name: string; readonly schema: Readonly<Record<string, unknown>> };

/** One request to a provider. */
export interface TextRequest {
  readonly model: string;
  readonly messages: readonly TextMessage[];
  readonly output: TextOutputFormat;
  readonly max_output_tokens: number;
  readonly reasoning_effort?: ReasoningEffort | undefined;
  readonly temperature?: number | undefined;
  readonly top_p?: number | undefined;
}

/** The provider's token usage (ADR-0019 §9): kept for charging later, never priced now. */
export interface TextUsage {
  readonly input_tokens: number;
  readonly cached_input_tokens: number;
  readonly output_tokens: number;
  readonly reasoning_tokens: number;
}

/** Why a response that came cannot be used (the detail of TEXT_OUTPUT_INVALID; never the model's text). */
export type InvalidReason = "INCOMPLETE" | "REFUSED" | "NOT_JSON" | "MALFORMED";

/** Why no response came (logged on its own; all of them are TEXT_PROVIDER_UNAVAILABLE). */
export type UnavailableCause = "TIMEOUT" | "ABORTED" | "NETWORK" | "SERVER" | "MALFORMED";

export type TextOutcome =
  /** The model's text, complete (`status = completed`, no refusal). */
  | { readonly kind: "COMPLETED"; readonly text: string; readonly usage: TextUsage | null }
  /** The provider refused the request (4xx but 408). */
  | { readonly kind: "REJECTED"; readonly status: number }
  /** No usable answer: a timeout, an abort, a network error, 408 / 5xx, a body that is not JSON. */
  | { readonly kind: "UNAVAILABLE"; readonly cause: UnavailableCause; readonly status: number | null }
  /** A response came but cannot be used: cut short, refused, or not of the expected shape. */
  | { readonly kind: "INVALID"; readonly reason: InvalidReason; readonly usage: TextUsage | null };

/** A provider adapter: one request per call, never retried by itself; `signal` aborts the request in flight. */
export interface TextProviderAdapter {
  generate(request: TextRequest, signal: AbortSignal): Promise<TextOutcome>;
}
