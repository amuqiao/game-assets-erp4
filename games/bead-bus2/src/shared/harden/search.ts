// 加难时挑哪个操作（B2-0007 §4）：得分最高者，同分按种子。操作集、打分、对象选择、步长与见证修补也是骨架；挑法只有
// 这一种，是骨架代码（版本随骨架版本，ADR-0027 §10）。`scored` 只含有可用对象的操作、按 O1–O4 顺序；随机数取自子流
// `cand:<i>:start:<j>:ops`。
import type { SplitMix64 } from "../core/random.ts";
import type { ScoredOperation } from "./operations.ts";

export function pickOperation(scored: readonly ScoredOperation[], rng: SplitMix64): ScoredOperation | null {
  if (scored.length === 0) return null;
  const top = Math.max(...scored.map((s) => s.score));
  const tied = scored.filter((s) => s.score === top);
  return (tied.length === 1 ? tied[0] : tied[rng.below(tied.length)]) as ScoredOperation;
}
