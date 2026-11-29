// The fake provider (ADR-0019 §2): free and deterministic — a flat "icon" of the requested size: a white background and
// a centered block of three bands, their hues derived from the prompt's hash and a third of the color wheel apart, so a
// game that pixelises the picture (bead-bus) gets several colors, like the flat icons a real provider is asked for.
// Never chosen silently: a game picks it in its settings. Tests script failures per request (a refusal, an unknown
// outcome, a corrupt or missing image, or a wait) through `script`.
import { createHash } from "node:crypto";
import { encodePng } from "@erp4/sdk/png";
import type { ImageProvider, ImageRequest, ProviderOutcome, UnknownCause } from "../application/ports.ts";
import { dimensionsOf } from "../domain/models.ts";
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

/** An opaque color of `hue` degrees at the fixed saturation and value (integer arithmetic). */
function hueColor(hue: number): Rgb {
  const sector = Math.floor(hue / 60) % 6;
  const within = hue % 60;
  const low = Math.round((VALUE * (255 - SATURATION)) / 255);
  const falling = Math.round((VALUE * (255 * 60 - SATURATION * within)) / (255 * 60));
  const rising = Math.round((VALUE * (255 * 60 - SATURATION * (60 - within))) / (255 * 60));
  const table: readonly Rgb[] = [
    [VALUE, rising, low],
    [falling, VALUE, low],
    [low, VALUE, rising],
    [low, falling, VALUE],
    [rising, low, VALUE],
    [VALUE, low, falling],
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
  return encodePng({ width, height, data, channels: 3 });
}

/** White, with the middle 80% of each side filled by three horizontal bands of `colors`. */
export function flatIconPng(width: number, height: number, colors: readonly [Rgb, Rgb, Rgb]): Uint8Array {
  const data = new Uint8Array(width * height * 3).fill(255);
  const [x0, x1] = [Math.floor(width / 10), width - Math.floor(width / 10)];
  const [y0, y1] = [Math.floor(height / 10), height - Math.floor(height / 10)];
  for (let y = y0; y < y1; y++) {
    const color = colors[Math.min(2, Math.floor(((y - y0) * 3) / (y1 - y0)))] as Rgb;
    for (let x = x0; x < x1; x++) data.set(color, (y * width + x) * 3);
  }
  return encodePng({ width, height, data, channels: 3 });
}

export function fakeImage(request: Pick<ImageRequest, "prompt" | "size">): Uint8Array {
  const { width, height } = dimensionsOf(request.size);
  return flatIconPng(width, height, fakeColors(request.prompt));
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
