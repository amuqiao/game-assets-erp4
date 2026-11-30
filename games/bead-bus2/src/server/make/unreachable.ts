// 不可达策略（R19，策略模式；B2-0010 §2、B2-0006 §4）：准入判定「抽到的车位压力目标点 t_dock > ceiling_dock」后，按
// `on_unreachable` 选策略；未触发时照常生产。`ceiling_dock` 是偏乐观的估计，只进报告与本判定，不截断搜索。其他指标没有
// 事前判据，事后在精测里发现，一律按 nearest 落件。
//   nearest   （首版）跑满全部候选，按损失挑最近的候选精测后落件；spec_hit = false。
//   reject    （预留）不进入生成，`BEAD_BUS2_SPEC_UNREACHABLE`。
//   downgrade （预留）生效目标点把 t_dock 截到 ceiling_dock，其余不变。
// 预留的两种登记为「未实现」：选中即 `BEAD_BUS2_SPEC_INVALID`（明确报错，不静默回退）。新增策略只加一个实现。
import type { Targets, UnreachablePolicy } from "../../shared/index.ts";

export const SPEC_INVALID = "BEAD_BUS2_SPEC_INVALID";

export interface UnreachableInput {
  readonly targets: Targets;
  readonly ceilingDock: number;
}

export type UnreachableDecision =
  | {
      readonly action: "generate";
      /** 生效的目标点（nearest 不改）。 */
      readonly targets: Targets;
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

export const UNREACHABLE_STRATEGIES: { readonly [K in UnreachablePolicy]: UnreachableStrategy } = {
  nearest: {
    key: "nearest",
    implemented: true,
    decide: ({ targets, ceilingDock }) => ({
      action: "generate",
      targets,
      note: `画作车位压力估计 ${ceilingDock} < 目标点 ${targets.dock_pressure}，按 nearest 跑满候选`,
    }),
  },
  reject: unimplemented("reject"),
  downgrade: unimplemented("downgrade"),
};

/** 不可达判定的结果：`triggered` 为假时照常生产，`policy` 记触发时用的策略。 */
export type Unreachable =
  | { readonly triggered: false }
  | { readonly triggered: true; readonly policy: UnreachablePolicy; readonly decision: UnreachableDecision };

export function decideUnreachable(policy: UnreachablePolicy, input: UnreachableInput): Unreachable {
  const target = input.targets.dock_pressure;
  if (target === undefined || target <= input.ceilingDock) return { triggered: false };
  return { triggered: true, policy, decision: UNREACHABLE_STRATEGIES[policy].decide(input) };
}
