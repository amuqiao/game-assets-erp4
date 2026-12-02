// 加难选择 SearchStrategy（B2-0007 §4）：从打过分的操作里挑哪一个。操作集、打分、对象选择、步长与见证修补是骨架；
// 这里只决定选哪个操作。`scored` 只含有可用对象的操作、按 O1–O4 顺序；`mix` 是骨架的配比先验；随机数取自子流
// `cand:<i>:start:<j>:ops`。
//   priority（默认）  得分最高者，同分按种子。
//   weighted          有对象且得分为正的操作按 `mix` 抽样；正分操作不足两个时走最高分规则。
import type { SplitMix64 } from "../random.ts";
import { type Component, registry } from "../registry.ts";
import type { OperationKey, ScoredOperation } from "./operations.ts";

export interface SearchStrategy extends Component {
  select(
    scored: readonly ScoredOperation[],
    mix: Readonly<Record<OperationKey, number>>,
    rng: SplitMix64,
  ): ScoredOperation | null;
}

/** 得分最高者，同分按种子。 */
function highest(scored: readonly ScoredOperation[], rng: SplitMix64): ScoredOperation {
  const top = Math.max(...scored.map((s) => s.score));
  const tied = scored.filter((s) => s.score === top);
  return (tied.length === 1 ? tied[0] : tied[rng.below(tied.length)]) as ScoredOperation;
}

export const priority: SearchStrategy = {
  key: "priority",
  version: 1,
  title: "最高分优先",
  select: (scored, _mix, rng) => (scored.length === 0 ? null : highest(scored, rng)),
};

export const weighted: SearchStrategy = {
  key: "weighted",
  version: 1,
  title: "正分操作加权抽样",
  select(scored, mix, rng) {
    if (scored.length === 0) return null;
    const positive = scored.filter((s) => s.score > 0);
    if (positive.length < 2) return highest(scored, rng);
    let ticket = rng.below(positive.reduce((sum, s) => sum + mix[s.op], 0));
    for (const s of positive) {
      ticket -= mix[s.op];
      if (ticket < 0) return s;
    }
    throw new Error("search strategy: operation weights did not select an operation");
  },
};

export const SEARCH_STRATEGIES = registry<SearchStrategy>("search strategy", [priority, weighted]);

export const DEFAULT_SEARCH = "priority";
