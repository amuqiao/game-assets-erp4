// 不可达策略 UnreachablePolicy（R19，B2-0010 §3.2）：难度模型胜率没有事前判据（画作能做到多难只有加难之后才知道），
// 准入不判不可达；不可达只在精测后体现为「全部候选都没命中」，这时 fallback 步按出关配置 `unreachable.name` 调用策略。
// `ceiling_dock` 只进报告。
//   nearest  （首版、默认）跑满全部候选，按挑选规则的排序落件；spec_hit = false，说明文案用难度模型的中文名称呼胜率，
//            写目标点、最近候选的精测值与偏易 / 偏难（只有精测有读数的候选可挑，Q10-5）。
// 新增策略 = 写一个实现 + 登记一行 + 通过合格测试，不改编排步骤。策略表用策略模板（ADR-0027 §9）：经 `run` 调用，
// 每次校验交付。
import { defineStrategyRegistry, strategyContract, z } from "@erp4/sdk";

export interface UnreachableInput {
  /** 难度模型的名与中文名（说明文案用）。 */
  readonly model: { readonly name: string; readonly title: string };
  /** 目标点 t、容差 ε 与难度区间。 */
  readonly target: number;
  readonly tolerance: number;
  readonly interval: readonly [number, number];
  /** 排第一的候选的精测胜率。 */
  readonly nearest: number;
}

export type UnreachableDecision =
  | {
      readonly action: "emit";
      /** 写进报告的说明。 */
      readonly note: string;
    }
  | { readonly action: "fail"; readonly code: string; readonly detail: string };

const CONTRACT = strategyContract({
  input: z.object({
    model: z.object({ name: z.string().min(1), title: z.string().min(1) }),
    target: z.number().min(0).max(1),
    tolerance: z.number().min(0),
    interval: z.tuple([z.number(), z.number()]).readonly(),
    nearest: z.number().min(0).max(1),
  }),
  output: z.union([
    z.strictObject({ action: z.literal("emit"), note: z.string().min(1) }),
    z.strictObject({ action: z.literal("fail"), code: z.string().min(1), detail: z.string().min(1) }),
  ]),
  context: () => ({}),
  examples: [
    { model: { name: "l2", title: "L2 玩家" }, target: 0.6, tolerance: 0.02, interval: [0.5, 0.75], nearest: 0.9 },
    { model: { name: "l2", title: "L2 玩家" }, target: 0.6, tolerance: 0.02, interval: [0.5, 0.75], nearest: 0.2 },
  ],
});

const round3 = (v: number) => Math.round(v * 1000) / 1000;

export const nearest = CONTRACT.define({
  key: "nearest",
  version: 1,
  title: "产出最近候选",
  apply: ({ model, target, tolerance, interval, nearest }) => {
    const goal = `${model.title}胜率目标点 ${target}（区间 [${interval[0]}, ${interval[1]}]，容差 ${tolerance}）`;
    return {
      action: "emit",
      note: `全部候选都没命中：${goal}，最近候选精测 ${round3(nearest)}，${nearest > target ? "偏易" : "偏难"}；按 nearest 落件`,
    };
  },
});

export const UNREACHABLE_POLICIES = defineStrategyRegistry({
  kind: "unreachable_policy",
  title: "不可达策略",
  contract: CONTRACT,
  entries: [nearest],
});

export const DEFAULT_UNREACHABLE = "nearest";

/** 全部候选都没命中时按策略决定（命中了就不调）。 */
export function decideUnreachable(policy: string, input: UnreachableInput): UnreachableDecision {
  return UNREACHABLE_POLICIES.get(policy).run(input, {});
}
