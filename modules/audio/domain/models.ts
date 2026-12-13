// The audio providers and their models (ADR-0042 §7): a dictionary in code, not a gateway. Facts come from the
// provider's documentation at the time of integration (Lyria 3 on the Gemini API, `models.generateContent`).
// `audio.generate` asks for a kind, a prompt and a duration; the model comes from the basis frozen at the root's
// admission.
import type { AudioKind, AudioProvider } from "../contract/schemas.ts";

/** The longest clip the contract accepts at all (ten minutes); a model's own limit is its capability. */
export const AUDIO_DURATION_MAX_MS = 600_000;
export const AUDIO_PROMPT_MAX = 4000;

/** What a model can do: a request it cannot serve is refused at admission, never degraded silently. */
export interface ModelCapabilities {
  /** The longest clip one request may ask for; a fixed-length model returns exactly that, the product cuts it. */
  readonly max_duration_ms: number;
  readonly max_prompt_chars: number;
}

export interface ModelEntry {
  readonly id: string;
  readonly title: string;
  readonly capabilities: ModelCapabilities;
}

export interface ProviderEntry {
  readonly id: AudioProvider;
  readonly title: string;
  /** The first model is the provider's default. */
  readonly models: readonly ModelEntry[];
}

export const PROVIDERS: readonly ProviderEntry[] = [
  {
    id: "GEMINI",
    title: "Google Gemini 音乐（Lyria，真实付费）",
    models: [
      // Lyria 3 Clip returns a fixed 30 s MP3; the product cuts it to the length it needs.
      {
        id: "lyria-3-clip-preview",
        title: "Lyria 3 Clip（固定 30 秒 MP3）",
        capabilities: { max_duration_ms: 30_000, max_prompt_chars: 2000 },
      },
      // The full-length model: the length follows the prompt up to the dictionary's limit; longer is cut by the product.
      {
        id: "lyria-3.5",
        title: "Lyria 3.5（整曲）",
        capabilities: { max_duration_ms: 180_000, max_prompt_chars: 4000 },
      },
    ],
  },
  {
    id: "FAKE",
    title: "假供应商（免费，确定性合成音）",
    models: [
      {
        id: "fake-audio",
        title: "确定性合成音",
        capabilities: { max_duration_ms: AUDIO_DURATION_MAX_MS, max_prompt_chars: AUDIO_PROMPT_MAX },
      },
    ],
  },
];

export function providerEntry(id: AudioProvider): ProviderEntry {
  const entry = PROVIDERS.find((p) => p.id === id);
  if (entry === undefined) throw new Error(`Unknown audio provider ${id}`);
  return entry;
}

export function hasModel(provider: AudioProvider, model: string): boolean {
  return providerEntry(provider).models.some((m) => m.id === model);
}

/** What one request needs of its model. */
export interface ModelNeeds {
  readonly kind: AudioKind;
  readonly duration_ms: number;
  readonly prompt_length: number;
}

/**
 * Why the model cannot serve `needs`, as `{ code, message }` (empty when it can); an unknown model is a wiring bug
 * (checked when the setting is saved).
 */
export function unsupported(
  provider: AudioProvider,
  model: string,
  needs: ModelNeeds,
): { code: "AUDIO_MODEL_UNSUPPORTED" | "AUDIO_PROMPT_TOO_LONG"; message: string }[] {
  const entry = providerEntry(provider).models.find((m) => m.id === model);
  if (entry === undefined) throw new Error(`Audio provider ${provider} has no model ${model}`);
  const problems: { code: "AUDIO_MODEL_UNSUPPORTED" | "AUDIO_PROMPT_TOO_LONG"; message: string }[] = [];
  if (needs.duration_ms > entry.capabilities.max_duration_ms)
    problems.push({
      code: "AUDIO_MODEL_UNSUPPORTED",
      message: `模型 ${model} 最长 ${entry.capabilities.max_duration_ms} 毫秒，这次要 ${needs.duration_ms} 毫秒`,
    });
  if (needs.prompt_length > entry.capabilities.max_prompt_chars)
    problems.push({
      code: "AUDIO_PROMPT_TOO_LONG",
      message: `模型 ${model} 的提示词最多 ${entry.capabilities.max_prompt_chars} 字，这次 ${needs.prompt_length} 字`,
    });
  return problems;
}
