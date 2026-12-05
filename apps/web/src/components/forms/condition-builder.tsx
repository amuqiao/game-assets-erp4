// 条件构建器（ADR-0033，ADR-0032 §2 白名单）：react-querybuilder 加它的 antd 控件，压成合同的两层——组间「或」、组内
// 「且」，不再嵌套（`flat`：根上只有一组，用于件查询）。字段来自产品的属性声明（含来源角色路径），运算符按属性类型限定，
// 值按类型编辑（数字、枚举选项、范围）。输出条件组，或说明哪里还没填完。保存被拒时，错误指针所指的条件按位置经
// react-querybuilder 自带的校验标出（`queryBuilder-invalid`）。
// 行编辑（条件取值）在 condition-builder-value.tsx，组编辑（两层的增删、连接词、被拒标记）在 condition-builder-group.tsx。
import { antdTranslations, QueryBuilderAntD } from "@react-querybuilder/antd";
import { useState } from "react";
import { QueryBuilder, type RuleGroupType, type RuleGroupTypeAny } from "react-querybuilder";
import {
  type Condition,
  type ConditionField,
  type ConditionOp,
  defaultValue,
  fromRuleGroup,
  type GroupsResult,
  OP_TITLES,
  OPS_BY_TYPE,
  toRuleGroup,
} from "../../lib/conditions.ts";
import "react-querybuilder/dist/query-builder-layout.css";
import { AddGroup, AddRule, Joiner, markInvalid, Remove, type Shape } from "./condition-builder-group.tsx";
import { type FieldData, ValueEditor } from "./condition-builder-value.tsx";

export interface ConditionBuilderProps {
  readonly fields: readonly ConditionField[];
  /** The groups the builder starts from; later changes come back through `onChange` only. */
  readonly initial: readonly (readonly Condition[])[];
  readonly onChange: (result: GroupsResult) => void;
  /** One AND group at the root (item queries); otherwise groups joined by OR (grade ladders). */
  readonly flat?: boolean;
  /** Most groups allowed (grade ladders: 8 per grade, ADR-0023 §4). */
  readonly maxGroups?: number;
  /** 要标为被拒的条件，按 [组, 条件] 位置（保存的错误指针）。 */
  readonly invalid?: readonly (readonly [number, number])[];
}

const TRANSLATIONS = {
  ...antdTranslations,
  addRule: { label: "添加条件", title: "添加条件" },
  addGroup: { label: "添加「或」组", title: "添加一组条件，与其他组是「或」" },
  removeRule: { label: "删除", title: "删除这个条件" },
  removeGroup: { label: "删除组", title: "删除这一组" },
};

export function ConditionBuilder({
  fields,
  initial,
  onChange,
  flat = false,
  maxGroups = 8,
  invalid = [],
}: ConditionBuilderProps) {
  const [query, setQuery] = useState<RuleGroupType>(() => toRuleGroup(initial, flat));
  const fieldData: FieldData[] = fields.map((field) => ({
    name: field.name,
    value: field.name,
    label: field.label,
    attribute: field.attribute,
    operators: OPS_BY_TYPE[field.attribute.type].map((op) => ({
      name: op,
      value: op,
      label: OP_TITLES[op],
      ...(op === "EXISTS" ? { arity: "unary" as const } : {}),
    })),
  }));
  const context: Shape = { flat, maxGroups };
  return (
    <QueryBuilderAntD>
      <QueryBuilder
        fields={fieldData}
        query={query}
        onQueryChange={(next) => {
          setQuery(next);
          onChange(fromRuleGroup(next, fields));
        }}
        controlElements={{
          addRuleAction: AddRule,
          addGroupAction: AddGroup,
          removeRuleAction: Remove,
          removeGroupAction: Remove,
          combinatorSelector: Joiner,
          valueEditor: ValueEditor,
        }}
        translations={TRANSLATIONS}
        context={context}
        {...(invalid.length > 0 ? { validator: (q: RuleGroupTypeAny) => markInvalid(q, invalid, flat) } : {})}
        showCombinatorsBetweenRules
        addRuleToNewGroups
        resetOnOperatorChange
        getDefaultValue={(rule, { fieldData: data }) =>
          defaultValue(rule.operator as ConditionOp, (data as FieldData).attribute)
        }
      />
    </QueryBuilderAntD>
  );
}
