// The image providers and their models (ADR-0019 §2): a dictionary in code, not a gateway (user ruling: "暂时不维护复杂的
// 模型网关……比如字典", default flare). `images.generate` asks for a size and a quality; the model comes from the basis
// frozen at the root's admission.

/** The providers, by the contract's enum values. */
export type ProviderId = "OPENAI" | "FAKE";

/** `1536x1536`（2.36 MP）给组图用：格多时每格才够大（M11 阶段 2a++）。 */
export const IMAGE_SIZES = ["1024x1024", "1536x1024", "1024x1536", "1536x1536"] as const;
export const IMAGE_MAX_DIMENSION = 3840;
export type ImageSize = `${number}x${number}`;

/** Sunburst/Flare 的原生画布约束，FAKE 同样遵守以便在付费前预检。 */
export function isImageSize(size: string): size is ImageSize {
  if (!/^[1-9]\d{0,3}x[1-9]\d{0,3}$/.test(size)) return false;
  const [width, height] = size.split("x").map(Number) as [number, number];
  return (
    width % 16 === 0 &&
    height % 16 === 0 &&
    Math.max(width, height) <= IMAGE_MAX_DIMENSION &&
    width <= height * 3 &&
    height <= width * 3 &&
    width * height >= 655360 &&
    width * height <= 8294400
  );
}

export const IMAGE_QUALITIES = ["low", "medium", "high"] as const;
export type ImageQuality = (typeof IMAGE_QUALITIES)[number];

/** 背景（OpenAI Images API 的 `background`）：`auto` 由模型自定，`transparent` 出带透明通道的 PNG，`opaque` 不透明。 */
export const IMAGE_BACKGROUNDS = ["auto", "opaque", "transparent"] as const;
export type ImageBackground = (typeof IMAGE_BACKGROUNDS)[number];

/** What a model can do (ADR-0042 §6): a request it cannot serve is refused at admission, never degraded silently. */
export interface ModelCapabilities {
  /** How many reference images one request may carry; 0 = no references. */
  readonly max_references: number;
  /** Whether `background: transparent` gives a real alpha channel (not a painted checkerboard). */
  readonly native_transparency: boolean;
}

export interface ModelEntry {
  readonly id: string;
  readonly title: string;
  readonly capabilities: ModelCapabilities;
}

export interface ProviderEntry {
  readonly id: ProviderId;
  readonly title: string;
  /** The first model is the provider's default. */
  readonly models: readonly ModelEntry[];
}

const OPENAI_CAPABILITIES: ModelCapabilities = { max_references: 16, native_transparency: true };

export const PROVIDERS: readonly ProviderEntry[] = [
  {
    id: "OPENAI",
    title: "OpenAI 图像（真实付费）",
    models: [
      // OpenAI SDK 7.57 `images.edit`: up to 16 input images; both support transparent backgrounds.
      { id: "gpt-image-2.5-flare", title: "GPT Image 2.5 Flare", capabilities: OPENAI_CAPABILITIES },
      { id: "gpt-image-2.5-sunburst", title: "GPT Image 2.5 Sunburst", capabilities: OPENAI_CAPABILITIES },
    ],
  },
  {
    id: "FAKE",
    title: "假供应商（免费，确定性色块图）",
    models: [
      // 参考图摘要并进配色的哈希（同参考同图）；fake-multi 不收参考，用来测「不支持即拒」。
      { id: "fake-flat", title: "确定性三色色块图", capabilities: { max_references: 16, native_transparency: true } },
      { id: "fake-multi", title: "确定性多色主体图", capabilities: { max_references: 0, native_transparency: true } },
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

/** What one request needs of its model. */
export interface ModelNeeds {
  readonly references: number;
  readonly transparent: boolean;
}

/** Why the model cannot serve `needs` (empty when it can); an unknown model is a wiring bug (checked when set). */
export function unsupported(provider: ProviderId, model: string, needs: ModelNeeds): string[] {
  const entry = providerEntry(provider).models.find((m) => m.id === model);
  if (entry === undefined) throw new Error(`Image provider ${provider} has no model ${model}`);
  const problems: string[] = [];
  if (needs.references > entry.capabilities.max_references)
    problems.push(
      entry.capabilities.max_references === 0
        ? `模型 ${model} 不收参考图`
        : `模型 ${model} 最多收 ${entry.capabilities.max_references} 张参考图，这次 ${needs.references} 张`,
    );
  if (needs.transparent && !entry.capabilities.native_transparency) problems.push(`模型 ${model} 不能原生出透明背景`);
  return problems;
}

/** Width and height of a size (`<w>x<h>`). */
export function dimensionsOf(size: ImageSize): { readonly width: number; readonly height: number } {
  const [width, height] = size.split("x").map(Number) as [number, number];
  return { width, height };
}
