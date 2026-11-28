// Rules shared by the server and the player. Pure and deterministic: no node:*, no Math.random, no Date.now (ADR-0028).
export function totalScore(scores: readonly number[]): number {
  return scores.reduce((sum, score) => sum + score, 0);
}
