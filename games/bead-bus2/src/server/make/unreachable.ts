// 不可达策略（R19，策略模式；B2-0010 §3.2）：L2 胜率没有事前判据（画作能做到多难只有加难之后才知道），准入不判
// 不可达；不可达只在精测后体现为「全部候选都没命中」，这时按 `on_unreachable` 选策略。`ceiling_dock` 只进报告。
//   nearest  （首版）跑满全部候选，按损失挑最近的候选精测后落件；spec_hit = false，报告写目标点、最近候选的精测 p̂、
//            偏易 / 偏难。
// 新增策略只加一个实现，不改编排步骤。
import { type Component, registry } from "../../shared/index.ts";

export interface UnreachableInput {
  /** 目标点 t、容差 ε 与区间。 */
  readonly target: number;
  readonly tolerance: number;
  readonly interval: readonly [number, number];
  /** 最近候选的精测 L2 胜率（没有精测读数为 null）。 */
  readonly nearest: number | null;
}

export type UnreachableDecision =
  | {
      readonly action: "emit";
      /** 写进报告「目标」块的说明。 */
      readonly note: string;
    }
  | { readonly action: "fail"; readonly code: string; readonly detail: string };

export interface UnreachableStrategy extends Component {
  decide(input: UnreachableInput): UnreachableDecision;
}

const round3 = (v: number) => Math.round(v * 1000) / 1000;

export const nearest: UnreachableStrategy = {
  key: "nearest",
  version: 1,
  title: "产出最近候选",
  decide: ({ target, tolerance, interval, nearest }) => ({
    action: "emit",
    note:
      nearest === null
        ? `全部候选都没命中：L2 胜率目标点 ${target}（区间 [${interval[0]}, ${interval[1]}]，容差 ${tolerance}），最近候选没有精测读数；按 nearest 落件`
        : `全部候选都没命中：L2 胜率目标点 ${target}（区间 [${interval[0]}, ${interval[1]}]，容差 ${tolerance}），最近候选精测 ${round3(nearest)}，${nearest > target ? "偏易" : "偏难"}；按 nearest 落件`,
  }),
};

export const UNREACHABLE_POLICIES = registry<UnreachableStrategy>("unreachable policy", [nearest]);

/** 全部候选都没命中时按策略决定（命中了就不调）。 */
export function decideUnreachable(policy: string, input: UnreachableInput): UnreachableDecision {
  return UNREACHABLE_POLICIES.get(policy).decide(input);
}
