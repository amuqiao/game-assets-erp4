// The image providers and their models (ADR-0019 §2): a dictionary in code, not a gateway (user ruling: "暂时不维护复杂的
// 模型网关……比如字典", default flare). `images.generate` asks for a size and a quality; the model comes from the basis
// frozen at the root's admission.

/** The providers, by the contract's enum values. */
export type ProviderId = "OPENAI" | "FAKE";

export const IMAGE_SIZES = ["1024x1024", "1536x1024", "1024x1536"] as const;
export type ImageSize = (typeof IMAGE_SIZES)[number];

export const IMAGE_QUALITIES = ["low", "medium", "high"] as const;
export type ImageQuality = (typeof IMAGE_QUALITIES)[number];

/** 背景（OpenAI Images API 的 `background`）：`auto` 由模型自定，`transparent` 出带透明通道的 PNG，`opaque` 不透明。 */
export const IMAGE_BACKGROUNDS = ["auto", "opaque", "transparent"] as const;
export type ImageBackground = (typeof IMAGE_BACKGROUNDS)[number];

export interface ModelEntry {
  readonly id: string;
  readonly title: string;
}

export interface ProviderEntry {
  readonly id: ProviderId;
  readonly title: string;
  /** The first model is the provider's default. */
  readonly models: readonly ModelEntry[];
}

export const PROVIDERS: readonly ProviderEntry[] = [
  {
    id: "OPENAI",
    title: "OpenAI 图像（真实付费）",
    models: [
      { id: "gpt-image-2.5-flare", title: "GPT Image 2.5 Flare" },
      { id: "gpt-image-2.5-sunburst", title: "GPT Image 2.5 Sunburst" },
    ],
  },
  {
    id: "FAKE",
    title: "假供应商（免费，确定性色块图）",
    models: [
      { id: "fake-flat", title: "确定性三色色块图" },
      { id: "fake-multi", title: "确定性多色主体图" },
    ],
  },
];

export function providerEntry(id: ProviderId): ProviderEntry {
  const entry = PROVIDERS.find((p) => p.id === id);
  if (entry === undefined) throw new Error(`Unknown image provider ${id}`);
  return entry;
}

export function hasModel(provider: ProviderId, model: string): boolean {
  return providerEntry(provider).models.some((m) => m.id === model);
}

/** Width and height of a size (`<w>x<h>`). */
export function dimensionsOf(size: ImageSize): { readonly width: number; readonly height: number } {
  const [width, height] = size.split("x").map(Number) as [number, number];
  return { width, height };
}
