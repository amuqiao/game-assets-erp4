// 不可达策略（R19，策略模式；B2-0010 §2、B2-0008 §3）：L2 胜率没有事前判据（画作能做到多难只有加难之后才知道），准入
// 不判不可达；不可达只在精测后体现为「全部候选都没命中」，这时按 `on_unreachable` 选策略。`ceiling_dock` 只进报告。
//   nearest   （首版）跑满全部候选，按损失挑最近的候选精测后落件；spec_hit = false，报告写目标点、最近候选的精测
//             p̂、偏易 / 偏难。
//   reject    （预留）全部候选未命中时不落件，`BEAD_BUS2_SPEC_UNREACHABLE`。
//   downgrade （预留）生效规格 = 把目标点移到最近候选精测值所在的预设区间。
// 预留的两种登记为「未实现」：规格校验已拒收（`SPEC_POLICY_NOT_IMPLEMENTED`），这里再兜一次明确报错，不静默回退。
// 新增策略只加一个实现，不改编排步骤。
import type { UnreachablePolicy } from "../../shared/index.ts";

export const SPEC_INVALID = "BEAD_BUS2_SPEC_INVALID";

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

export interface UnreachableStrategy {
  readonly key: UnreachablePolicy;
  readonly implemented: boolean;
  decide(input: UnreachableInput): UnreachableDecision;
}

const unimplemented = (key: UnreachablePolicy): UnreachableStrategy => ({
  key,
  implemented: false,
  decide: () => ({ action: "fail", code: SPEC_INVALID, detail: `不可达策略 ${key} 尚未实现（首版只有 nearest）` }),
});

const round3 = (v: number) => Math.round(v * 1000) / 1000;

export const UNREACHABLE_STRATEGIES: { readonly [K in UnreachablePolicy]: UnreachableStrategy } = {
  nearest: {
    key: "nearest",
    implemented: true,
    decide: ({ target, tolerance, interval, nearest }) => ({
      action: "emit",
      note:
        nearest === null
          ? `全部候选都没命中：L2 胜率目标点 ${target}（区间 [${interval[0]}, ${interval[1]}]，容差 ${tolerance}），最近候选没有精测读数；按 nearest 落件`
          : `全部候选都没命中：L2 胜率目标点 ${target}（区间 [${interval[0]}, ${interval[1]}]，容差 ${tolerance}），最近候选精测 ${round3(nearest)}，${nearest > target ? "偏易" : "偏难"}；按 nearest 落件`,
    }),
  },
  reject: unimplemented("reject"),
  downgrade: unimplemented("downgrade"),
};

/** 全部候选都没命中时按策略决定（命中了就不调）。 */
export function decideUnreachable(policy: UnreachablePolicy, input: UnreachableInput): UnreachableDecision {
  return UNREACHABLE_STRATEGIES[policy].decide(input);
}
