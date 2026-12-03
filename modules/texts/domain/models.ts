// The text providers and their models (ADR-0019 §11): a dictionary in code, no prices (first version is not charged).
// The first model of a provider is its default. Capabilities are what was measured: `gpt-6-luna` takes `temperature` /
// `top_p` only with `reasoning.effort = none` (主 agent 实测 2026-11-30); unmeasured ones allow nothing extra.

export type TextProviderId = "OPENAI" | "FAKE";

export const REASONING_EFFORTS = ["none", "low", "medium", "high", "xhigh", "max"] as const;
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];

export interface TextModelEntry {
  readonly id: string;
  readonly title: string;
  /** The `reasoning_effort` values a request may name. */
  readonly efforts: readonly ReasoningEffort[];
  /** What the model uses when the request names none; null when unknown (then no effort is assumed). */
  readonly defaultEffort: ReasoningEffort | null;
  /**
   * When `temperature` / `top_p` are allowed: `ANY` (the fake ignores them), or the efforts under which the provider
   * accepts them (empty: never).
   */
  readonly sampling: "ANY" | readonly ReasoningEffort[];
}

export interface TextProviderEntry {
  readonly id: TextProviderId;
  readonly title: string;
  /** The first model is the provider's default. */
  readonly models: readonly TextModelEntry[];
}

export const TEXT_PROVIDER_ENTRIES: readonly TextProviderEntry[] = [
  {
    id: "OPENAI",
    title: "OpenAI 文本（真实付费，首版不计费）",
    models: [
      {
        id: "gpt-6-luna",
        title: "GPT-6 Luna",
        efforts: REASONING_EFFORTS,
        defaultEffort: "medium",
        sampling: ["none"],
      },
      {
        id: "gpt-5.4-mini",
        title: "GPT-5.4 mini",
        efforts: ["none", "low", "medium", "high", "xhigh"],
        defaultEffort: "none",
        sampling: [],
      },
      {
        // 模型页（2026-12-04）：effort none…max，默认 medium；temperature / top_p 未写明。
        id: "gpt-6.1-terra",
        title: "GPT-6.1 Terra",
        efforts: REASONING_EFFORTS,
        defaultEffort: "medium",
        sampling: [],
      },
      {
        // 模型页：API 拒绝 effort = none；low…max 取自第三方说明，未实测；默认值未写明。
        id: "gpt-6.2-sol",
        title: "GPT-6.2 Sol",
        efforts: ["low", "medium", "high", "xhigh", "max"],
        defaultEffort: null,
        sampling: [],
      },
    ],
  },
  {
    id: "FAKE",
    title: "假供应商（免费，按 schema 造确定性实例）",
    models: [
      {
        id: "fake-schema",
        title: "按 schema 造实例",
        efforts: REASONING_EFFORTS,
        defaultEffort: null,
        sampling: "ANY",
      },
    ],
  },
];

export function textProviderEntry(id: TextProviderId): TextProviderEntry {
  const entry = TEXT_PROVIDER_ENTRIES.find((p) => p.id === id);
  if (entry === undefined) throw new Error(`Unknown text provider ${id}`);
  return entry;
}

/** The model of a provider, or undefined when the dictionary has no such model. */
export function textModel(provider: TextProviderId, model: string): TextModelEntry | undefined {
  return textProviderEntry(provider).models.find((m) => m.id === model);
}
