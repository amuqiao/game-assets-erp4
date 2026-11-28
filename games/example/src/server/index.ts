// Server-only game code (may use Node built-ins and @erp4/sdk).
import { totalScore } from "../shared/index.ts";

export const describeScores = (scores: readonly number[]): string => `total ${totalScore(scores)}`;
