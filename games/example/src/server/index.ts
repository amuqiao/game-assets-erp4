// Server-only game code (may use Node built-ins and @erp4/sdk).
import { totalScore } from "../shared/index.ts";

export interface Tally {
  readonly total: number;
  readonly summary: string;
}

export function tally(scores: readonly number[]): Tally {
  const total = totalScore(scores);
  return { total, summary: `${scores.length} 个分数，合计 ${total}` };
}
