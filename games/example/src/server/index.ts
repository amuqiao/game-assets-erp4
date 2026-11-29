// Server-only game code (may use Node built-ins and @erp4/sdk). Deterministic text making for the example's notes.
import { totalScore } from "../shared/index.ts";

export interface Tally {
  readonly total: number;
  readonly summary: string;
}

export function tally(scores: readonly number[]): Tally {
  const total = totalScore(scores);
  return { total, summary: `${scores.length} 个分数，合计 ${total}` };
}

export interface WrittenNote {
  readonly title: string;
  readonly lines: number;
  readonly text: string;
}

/** The rows of an outline: `lines` numbered rows under the title. */
export function outline(title: string, lines: number): string[] {
  return Array.from({ length: lines }, (_, row) => `${title} 第 ${row + 1} 行`);
}

/** `count` notes; the n-th (from 0) has `lines + n` rows, capped at 20. */
export function writeNotes(params: { title: string; lines: number; count: number }): WrittenNote[] {
  return Array.from({ length: params.count }, (_, n) => {
    const lines = Math.min(20, params.lines + n);
    return { title: params.title, lines, text: outline(params.title, lines).join("\n") };
  });
}

/** A note written on from an earlier one: the earlier text, a separator, the new text. */
export function continueNote(previous: string, text: string): string {
  return `${previous}\n——接上——\n${text}`;
}

/** A collection: its title, then each note's text in order. */
export function collect(title: string, texts: readonly string[]): string {
  return [`# ${title}`, ...texts.map((text, index) => `## ${index + 1}\n${text}`)].join("\n");
}
