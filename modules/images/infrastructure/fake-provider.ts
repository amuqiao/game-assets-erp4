// 假供应商（ADR-0019 §2）：免费、确定性，同模型、同提示词、同尺寸得到同样的字节。两个模型：
// - `fake-flat`：白底，中间三条横带，三色色相取自提示词哈希、相差 120°，像素化后也能得到几种颜色；
// - `fake-multi`：纯白背景 + 居中的多色椭圆主体，按扇形等分成 N 色；N 读提示词里的「N colors」（如
//   `at most 6 distinct colors`），没有就取哈希，主体占画面的比例也取哈希（agent 裁决，B2）。
// 不会被悄悄选中：游戏在设置里选它。测试经 `script` 按请求编排失败（拒绝、结果未知、坏图、缺图或等待）。
import { createHash } from "node:crypto";
import { encodePng } from "@erp4/sdk/png";
import type { ImageProvider, ImageRequest, ProviderOutcome, UnknownCause } from "../application/ports.ts";
import { dimensionsOf, IMAGE_MAX_DIMENSION } from "../domain/models.ts";
import { type CallCost, FREE_COST } from "../domain/pricing.ts";

export type FakeAction =
  /** The image; `cost` stands in for a paid provider's (free when absent). */
  | { readonly kind: "IMAGE"; readonly cost?: CallCost }
  | { readonly kind: "REJECT"; readonly status: number }
  | { readonly kind: "UNKNOWN"; readonly cause: UnknownCause }
  /** A response whose image is not a PNG. */
  | { readonly kind: "NOT_PNG"; readonly cost?: CallCost }
  /** A PNG of another size than asked. */
  | { readonly kind: "WRONG_SIZE"; readonly cost?: CallCost }
  /** A response without image bytes. */
  | { readonly kind: "NO_IMAGE"; readonly cost?: CallCost };

export interface FakeProviderOptions {
  /** Decides each request's outcome (and may wait first); the image when it returns nothing. */
  readonly script?: (request: ImageRequest) => Promise<FakeAction | undefined>;
}

type Rgb = readonly [number, number, number];

const SATURATION = 191; // of 255
const VALUE = 217; // of 255: below any "white background" threshold a game may use
/** 多色主体里奇数序号的颜色用更暗的明度，相邻色相靠得近时仍拉得开。 */
const DARK_VALUE = 140;

/** An opaque color of `hue` degrees at the fixed saturation and value (integer arithmetic). */
function hueColor(hue: number, value = VALUE): Rgb {
  const sector = Math.floor(hue / 60) % 6;
  const within = hue % 60;
  const low = Math.round((value * (255 - SATURATION)) / 255);
  const falling = Math.round((value * (255 * 60 - SATURATION * within)) / (255 * 60));
  const rising = Math.round((value * (255 * 60 - SATURATION * (60 - within))) / (255 * 60));
  const table: readonly Rgb[] = [
    [value, rising, low],
    [falling, value, low],
    [low, value, rising],
    [low, falling, value],
    [rising, low, value],
    [value, low, falling],
  ];
  return table[sector] as Rgb;
}

/** The three band colors of a prompt: hues from its sha256, 120 degrees apart. */
export function fakeColors(prompt: string): readonly [Rgb, Rgb, Rgb] {
  const digest = createHash("sha256").update(prompt).digest();
  const base = ((digest[0] as number) * 256 + (digest[1] as number)) % 360;
  return [hueColor(base), hueColor((base + 120) % 360), hueColor((base + 240) % 360)];
}

/** An RGB8 PNG of one color (`encodePng` writes at a fixed level: the same arguments always give the same bytes). */
export function solidPng(width: number, height: number, rgb: Rgb): Uint8Array {
  const data = new Uint8Array(width * height * 3);
  for (let at = 0; at < data.length; at += 3) data.set(rgb, at);
  return encodePng({ width, height, data, channels: 3, max_dimension: IMAGE_MAX_DIMENSION });
}

/**
 * RGB8 像素编码成 PNG；`transparent` 时改为 RGBA8，等于背景色 `background` 的像素完全透明（`background: transparent`
 * 的请求：假供应商照真实供应商的语义出带透明通道的图）。
 */
function encodeWithBackground(
  width: number,
  height: number,
  rgb: Uint8Array,
  background: Rgb,
  transparent: boolean,
): Uint8Array {
  if (!transparent) return encodePng({ width, height, data: rgb, channels: 3, max_dimension: IMAGE_MAX_DIMENSION });
  const data = new Uint8Array(width * height * 4);
  for (let p = 0; p < width * height; p++) {
    const [r, g, b] = [rgb[p * 3] as number, rgb[p * 3 + 1] as number, rgb[p * 3 + 2] as number];
    const clear = r === background[0] && g === background[1] && b === background[2];
    data.set([r, g, b, clear ? 0 : 255], p * 4);
  }
  return encodePng({ width, height, data, channels: 4, max_dimension: IMAGE_MAX_DIMENSION });
}

/** White, with the middle 80% of each side filled by three horizontal bands of `colors`. */
export function flatIconPng(
  width: number,
  height: number,
  colors: readonly [Rgb, Rgb, Rgb],
  transparent = false,
): Uint8Array {
  const data = new Uint8Array(width * height * 3).fill(255);
  const [x0, x1] = [Math.floor(width / 10), width - Math.floor(width / 10)];
  const [y0, y1] = [Math.floor(height / 10), height - Math.floor(height / 10)];
  for (let y = y0; y < y1; y++) {
    const color = colors[Math.min(2, Math.floor(((y - y0) * 3) / (y1 - y0)))] as Rgb;
    for (let x = x0; x < x1; x++) data.set(color, (y * width + x) * 3);
  }
  return encodeWithBackground(width, height, data, [255, 255, 255], transparent);
}

/** 多色主体的颜色数上下限：提示词里写得更多或更少时取到边界。 */
export const MULTI_COLORS = { min: 1, max: 12 } as const;
/** 提示词里的颜色数：「6 colors」「at most 6 distinct colors」「5 colours」，取第一处。 */
const COLOR_COUNT = /\b(\d{1,3})\s+(?:distinct\s+)?colou?rs?\b/i;

export interface MultiPlan {
  /** 背景色。 */
  readonly background: Rgb;
  /** 主体的颜色，按扇形顺序（从正上方顺时针）。 */
  readonly colors: readonly Rgb[];
  /** 主体椭圆占画面面积的比例（0.30–0.60）。 */
  readonly coverage: number;
}

/**
 * `fake-multi` 的画法，全由提示词推出：颜色数读提示词里的「N colors」（夹到 1–12），没写就取哈希（3–8）；色相从哈希
 * 起步、按 360°/N 等分，奇数序号用暗色；主体占比取哈希，在 30%–60% 之间按 1% 取值。
 */
export function multiPlan(prompt: string): MultiPlan {
  const digest = createHash("sha256").update(prompt).digest();
  const asked = COLOR_COUNT.exec(prompt);
  const count =
    asked === null
      ? 3 + ((digest[2] as number) % 6)
      : Math.min(MULTI_COLORS.max, Math.max(MULTI_COLORS.min, Number(asked[1])));
  const base = ((digest[0] as number) * 256 + (digest[1] as number)) % 360;
  const colors = Array.from({ length: count }, (_, i) =>
    hueColor((base + Math.floor((i * 360) / count)) % 360, i % 2 === 0 ? VALUE : DARK_VALUE),
  );
  return { background: [255, 255, 255], colors, coverage: (30 + ((digest[3] as number) % 31)) / 100 };
}

/**
 * 纯色背景 + 居中椭圆主体：椭圆与画面同比例、面积占 `coverage`，从正上方顺时针等分成 `colors.length` 个扇形，每个
 * 扇形一种颜色（各色面积相同）。
 */
export function multiSubjectPng(width: number, height: number, plan: MultiPlan, transparent = false): Uint8Array {
  const data = new Uint8Array(width * height * 3);
  for (let at = 0; at < data.length; at += 3) data.set(plan.background, at);
  // 椭圆面积 = π·a·b，a = scale·w/2、b = scale·h/2，令它等于 coverage·w·h。
  const scale = Math.sqrt((4 * plan.coverage) / Math.PI);
  const [cx, cy] = [width / 2, height / 2];
  const [a, b] = [(scale * width) / 2, (scale * height) / 2];
  const count = plan.colors.length;
  for (let y = 0; y < height; y++) {
    const dy = (y + 0.5 - cy) / b;
    for (let x = 0; x < width; x++) {
      const dx = (x + 0.5 - cx) / a;
      if (dx * dx + dy * dy > 1) continue;
      // 从正上方顺时针的角度，归一到 [0, 1)。
      const turn = (Math.atan2(dx, -dy) / (2 * Math.PI) + 1) % 1;
      data.set(plan.colors[Math.min(count - 1, Math.floor(turn * count))] as Rgb, (y * width + x) * 3);
    }
  }
  return encodeWithBackground(width, height, data, plan.background, transparent);
}

/**
 * 一次 `IMAGE` 动作的图，按模型画；模型已在受理时核对过（`hasModel`），这里遇到别的模型是接线错误。带参考图时，参考
 * 的摘要按序接在提示词后面一起取哈希：同参考同图，换参考换图（ADR-0042 §6）。
 */
export function fakeImage(
  request: Pick<ImageRequest, "model" | "prompt" | "size"> & {
    readonly background?: ImageRequest["background"];
    readonly references?: ImageRequest["references"];
  },
): Uint8Array {
  const { width, height } = dimensionsOf(request.size);
  const transparent = request.background === "transparent";
  const seed = [request.prompt, ...(request.references ?? []).map((r) => r.sha256)].join("\n");
  switch (request.model) {
    case "fake-flat":
      return flatIconPng(width, height, fakeColors(seed), transparent);
    case "fake-multi":
      return multiSubjectPng(width, height, multiPlan(seed), transparent);
    default:
      throw new Error(`The fake provider has no model ${request.model}`);
  }
}

export function createFakeProvider(options: FakeProviderOptions = {}): ImageProvider {
  return {
    async generate(request): Promise<ProviderOutcome> {
      const action = (await options.script?.(request)) ?? { kind: "IMAGE" };
      const response = (extra: Record<string, unknown> = {}) =>
        new TextEncoder().encode(
          JSON.stringify({
            provider: "FAKE",
            model: request.model,
            size: request.size,
            quality: request.quality,
            background: request.background,
            ...(request.references.length === 0 ? {} : { references: request.references.map((r) => r.sha256) }),
            ...extra,
          }),
        );
      switch (action.kind) {
        case "REJECT":
          return { kind: "REJECTED", status: action.status };
        case "UNKNOWN":
          return { kind: "UNKNOWN", cause: action.cause, status: null };
        case "NOT_PNG":
          return {
            kind: "RECEIVED",
            image: new TextEncoder().encode("not a png"),
            response: response(),
            usage: null,
            cost: action.cost ?? FREE_COST,
          };
        case "WRONG_SIZE":
          return {
            kind: "RECEIVED",
            image: solidPng(16, 16, fakeColors(request.prompt)[0]),
            response: response(),
            usage: null,
            cost: action.cost ?? FREE_COST,
          };
        case "NO_IMAGE":
          return {
            kind: "RECEIVED",
            image: null,
            response: response({ data: [] }),
            usage: null,
            cost: action.cost ?? FREE_COST,
          };
        case "IMAGE":
          return {
            kind: "RECEIVED",
            image: fakeImage(request),
            response: response(),
            usage: null,
            cost: action.cost ?? FREE_COST,
          };
      }
    },
  };
}
