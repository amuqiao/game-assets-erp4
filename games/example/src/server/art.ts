// Server-only art helpers of the example (ADR-0030): the brightness a picture is measured and picked by, decoded with
// @erp4/sdk/png. Deterministic: the same bytes always give the same brightness.
import { decodePng } from "@erp4/sdk/png";

/** The two candidate images `example.art_draw` buys at once (two optional `images.generate` children). */
export const CANDIDATE_KEYS = ["a", "b"] as const;

/** Each candidate gets its own prompt, so the fake provider (colored by the prompt) paints them differently. */
export function candidatePrompt(prompt: string, key: (typeof CANDIDATE_KEYS)[number]): string {
  return `${prompt}（候选 ${key}）`;
}

/** The mean of R + G + B over every pixel, 0–765, rounded down. */
export function brightnessOf(png: Uint8Array): number {
  const { width, height, data } = decodePng(png);
  let sum = 0;
  for (let at = 0; at < data.length; at += 4)
    sum += (data[at] as number) + (data[at + 1] as number) + (data[at + 2] as number);
  return Math.floor(sum / (width * height));
}

export interface Measured {
  readonly id: string;
  readonly brightness: number;
}

/** The brightest candidate; the earlier one on a tie. */
export function brightest(candidates: readonly Measured[]): Measured {
  const [first, ...rest] = candidates;
  if (first === undefined) throw new Error("brightest: no candidates");
  return rest.reduce((best, next) => (next.brightness > best.brightness ? next : best), first);
}
