// Server side of the artwork (ADR-0030): PNG in and out, choosing among generated candidates, content validation.
// Every candidate is a PNG the provider returned (any size); the artwork stored is the chosen one pixelised onto the
// palette, one pixel per bead.
import type { GameContext, ProducedItem } from "@erp4/sdk";
import { decodePng, encodePng, PngError } from "@erp4/sdk/png";
import {
  admissionProblems,
  type Grid,
  gridFromRgba,
  gridShapeProblems,
  gridStats,
  gridToRgba,
  pixelize,
} from "../shared/index.ts";

export const PNG_MEDIA_TYPE = "image/png";
export const JSON_MEDIA_TYPE = "application/json";

export function artworkPng(grid: Grid): Uint8Array {
  return encodePng(gridToRgba(grid));
}

/** The grid an artwork PNG holds, or the reasons it is not a palette artwork (a bad file is a reason, not a throw). */
export function gridFromPng(bytes: Uint8Array): { grid: Grid } | { problems: string[] } {
  try {
    return gridFromRgba(decodePng(bytes));
  } catch (error) {
    if (error instanceof PngError) return { problems: [`PNG 无法读取（${error.code}）：${error.message}`] };
    throw error;
  }
}

export interface Candidate {
  readonly evidence_id: string;
  /** Why it is not admitted; empty when it is. */
  readonly problems: readonly string[];
  /** The pixelised grid; null when the image could not be read or is smaller than the grid. */
  readonly grid: Grid | null;
}

/** Pixelises one generated image to `side`×`side` and applies admission. */
export function assessImage(evidenceId: string, bytes: Uint8Array, side: number): Candidate {
  let image: ReturnType<typeof decodePng>;
  try {
    image = decodePng(bytes);
  } catch (error) {
    if (error instanceof PngError)
      return { evidence_id: evidenceId, problems: [`图片无法读取（${error.code}）：${error.message}`], grid: null };
    throw error;
  }
  if (image.width < side || image.height < side)
    return {
      evidence_id: evidenceId,
      problems: [`图片 ${image.width}×${image.height} 小于目标 ${side}×${side}`],
      grid: null,
    };
  const grid = pixelize(image, side, side);
  return { evidence_id: evidenceId, problems: admissionProblems(grid).map((p) => p.message), grid };
}

/**
 * The index of the candidate to keep, or null when none is admitted: admitted first, then more colours, then more
 * beads, then the earlier one.
 */
export function chooseCandidate(candidates: readonly Candidate[]): number | null {
  let best: { index: number; colors: number; beads: number } | null = null;
  candidates.forEach((candidate, index) => {
    if (candidate.grid === null || candidate.problems.length > 0) return;
    const { colors, beads } = gridStats(candidate.grid);
    if (best === null || colors > best.colors || (colors === best.colors && beads > best.beads))
      best = { index, colors, beads };
  });
  return best === null ? null : (best as { index: number }).index;
}

type Values = Readonly<Record<string, unknown>>;

/** `validate_content` of the artwork: a palette PNG that passes admission and agrees with the attributes. */
export function validateArtworkContent(content: Uint8Array, attributes: Values): readonly string[] {
  const read = gridFromPng(content);
  if ("problems" in read) return read.problems;
  const problems = [...gridShapeProblems(read.grid), ...admissionProblems(read.grid).map((p) => p.message)];
  const stats = gridStats(read.grid);
  const expected = { width: stats.width, height: stats.height, colors: stats.colors, beads: stats.beads };
  for (const [name, value] of Object.entries(expected))
    if (attributes[name] !== value) problems.push(`属性 ${name} 为 ${String(attributes[name])}，画作实际为 ${value}`);
  return problems;
}

/** What the artwork Jobs ask the image provider for: one square image per call (ADR-0019). */
export const IMAGE_REQUEST = { size: "1024x1024", quality: "low" } as const;

export function imagePrompt(themeEn: string): string {
  return `A simple flat icon of ${themeEn}, centered, bold solid colors, plain white background, no text.`;
}

/** Reads each piece of evidence and assesses it as a candidate (a missing piece ends the Job with EVIDENCE_EXPIRED). */
export async function assessEvidence(
  ctx: Pick<GameContext<unknown>, "readEvidence">,
  evidenceIds: readonly string[],
  side: number,
): Promise<Candidate[]> {
  const candidates: Candidate[] = [];
  for (const id of evidenceIds) {
    const evidence = await ctx.readEvidence(id);
    candidates.push(assessImage(id, evidence.content, side));
  }
  return candidates;
}

/** The artwork item for the grid: attributes measured from it, the PNG as content. */
export function artworkItem(title: string, grid: Grid): ProducedItem {
  const stats = gridStats(grid);
  return {
    attributes: { title, width: stats.width, height: stats.height, colors: stats.colors, beads: stats.beads },
    content: { bytes: artworkPng(grid), media_type: PNG_MEDIA_TYPE },
  };
}

/** Why no candidate was admitted, one line per candidate. */
export function rejectionSummary(candidates: readonly Candidate[]): string {
  return candidates.map((c) => `${c.evidence_id}：${c.problems.join("；")}`).join(" | ");
}
