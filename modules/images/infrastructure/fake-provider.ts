// The fake provider (ADR-0019 §2): free and deterministic — a solid PNG of the requested size, its color derived from
// the prompt's hash. Never chosen silently: a game picks it in its settings. Tests script failures per request (a
// refusal, an unknown outcome, a corrupt or missing image, or a wait) through `script`.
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

/** The color of a prompt: the first three bytes of its sha256. */
export function fakeColor(prompt: string): [number, number, number] {
  const digest = createHash("sha256").update(prompt).digest();
  return [digest[0] as number, digest[1] as number, digest[2] as number];
}

/** An RGB8 PNG of one color (`encodePng` writes at a fixed level: the same arguments always give the same bytes). */
export function solidPng(width: number, height: number, rgb: readonly [number, number, number]): Uint8Array {
  const data = new Uint8Array(width * height * 3);
  for (let at = 0; at < data.length; at += 3) data.set(rgb, at);
  return encodePng({ width, height, data, channels: 3 });
}

export function fakeImage(request: Pick<ImageRequest, "prompt" | "size">): Uint8Array {
  const { width, height } = dimensionsOf(request.size);
  return solidPng(width, height, fakeColor(request.prompt));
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
            image: solidPng(16, 16, fakeColor(request.prompt)),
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
