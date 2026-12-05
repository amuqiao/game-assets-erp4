// 条件构建器的组编辑（ConditionBuilder 的一部分，ADR-0032 §2 白名单）：只有两层——根上是组（`flat` 时直接是条件），
// 组里是条件；添加、删除、连接词与被拒条件的标记。
import { AntDActionElement } from "@react-querybuilder/antd";
import { Typography } from "antd";
import type {
  ActionWithRulesAndAddersProps,
  CombinatorSelectorProps,
  RuleGroupTypeAny,
  ValidationMap,
} from "react-querybuilder";

/** 构建器的形状，经 react-querybuilder 的 `context` 交给各控件。 */
export interface Shape {
  readonly flat: boolean;
  readonly maxGroups: number;
}

/** 添加条件：只在组里（`flat` 时在根上）。 */
export function AddRule(props: ActionWithRulesAndAddersProps) {
  const { flat } = props.context as Shape;
  return flat || props.level === 1 ? <AntDActionElement {...props} type="dashed" size="small" /> : null;
}

/** 添加组：只在根上，且不超过组数上限；`flat` 时没有。 */
export function AddGroup(props: ActionWithRulesAndAddersProps) {
  const { flat, maxGroups } = props.context as Shape;
  return !flat && props.level === 0 && (props.rules?.length ?? 0) < maxGroups ? (
    <AntDActionElement {...props} type="dashed" size="small" />
  ) : null;
}

/** 删除条件或组：安静的文字按钮，不用主按钮。 */
export const Remove = (props: ActionWithRulesAndAddersProps) => (
  <AntDActionElement {...props} type="text" size="small" />
);

/** 条件与组之间固定的连接词：一个字，不是选择。 */
export const Joiner = ({ value }: CombinatorSelectorProps) => (
  <Typography.Text type="secondary">{value === "or" ? "或" : "且"}</Typography.Text>
);

/** 被拒位置上的规则，按 react-querybuilder 给它们的 id。 */
export function markInvalid(query: RuleGroupTypeAny, invalid: readonly (readonly [number, number])[], flat: boolean) {
  const groups = flat ? [query] : query.rules;
  const map: ValidationMap = {};
  for (const [group, condition] of invalid) {
    const holder = groups[group];
    const rule =
      holder !== undefined && typeof holder === "object" && "rules" in holder ? holder.rules[condition] : undefined;
    if (rule !== undefined && typeof rule === "object" && rule.id !== undefined) map[rule.id] = { valid: false };
  }
  return map;
}
