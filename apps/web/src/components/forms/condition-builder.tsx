// 条件构建器（ADR-0033，ADR-0032 §2 白名单）：react-querybuilder 加它的 antd 控件，压成合同的两层——组间「或」、组内
// 「且」，不再嵌套（`flat`：根上只有一组，用于件查询）。字段来自产品的属性声明（含来源角色路径），运算符按属性类型限定，
// 值按类型编辑（数字、枚举选项、范围）。输出条件组，或说明哪里还没填完。保存被拒时，错误指针所指的条件按位置经
// react-querybuilder 自带的校验标出（`queryBuilder-invalid`）。
import { AntDActionElement, antdTranslations, QueryBuilderAntD } from "@react-querybuilder/antd";
import { Flex, Input, InputNumber, Select, Typography } from "antd";
import { useState } from "react";
import {
  type ActionWithRulesAndAddersProps,
  type CombinatorSelectorProps,
  type Field,
  QueryBuilder,
  type RuleGroupType,
  type RuleGroupTypeAny,
  type ValidationMap,
  type ValueEditorProps,
} from "react-querybuilder";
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
import { shownValue, storedValue } from "../../lib/attribute-number.ts";

type Attribute = ConditionField["attribute"];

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

interface FieldData extends Field {
  readonly attribute: Attribute;
}

const TRANSLATIONS = {
  ...antdTranslations,
  addRule: { label: "添加条件", title: "添加条件" },
  addGroup: { label: "添加「或」组", title: "添加一组条件，与其他组是「或」" },
  removeRule: { label: "删除", title: "删除这个条件" },
  removeGroup: { label: "删除组", title: "删除这一组" },
};

const NUMERIC = new Set<Attribute["type"]>(["INTEGER", "DECIMAL"]);

/** 输入框尾部的单位（比例属性是「%」，按 ×100 输入）。 */
const unitSuffix = (attribute: Attribute) => (attribute.unit === null ? {} : { suffix: attribute.unit });

/** The scalar type a value of this attribute has (a list's element type). */
const scalarOf = (attribute: Attribute) =>
  attribute.type === "LIST" ? (attribute.item_type ?? "STRING") : attribute.type;

function ScalarInput({
  attribute,
  value,
  onChange,
}: {
  attribute: Attribute;
  value: unknown;
  onChange: (v: unknown) => void;
}) {
  const type = scalarOf(attribute);
  if (type === "ENUM")
    return (
      <Select
        aria-label="取值"
        style={{ minWidth: 120 }}
        value={value as string | undefined}
        options={(attribute.enum_values ?? []).map((entry) => ({ value: entry.value, label: entry.title }))}
        onChange={onChange}
      />
    );
  if (type === "BOOLEAN")
    return (
      <Select
        aria-label="取值"
        style={{ minWidth: 80 }}
        value={value as boolean | undefined}
        options={[
          { value: true, label: "是" },
          { value: false, label: "否" },
        ]}
        onChange={onChange}
      />
    );
  if (NUMERIC.has(type))
    return (
      <InputNumber
        aria-label="取值"
        value={typeof value === "number" ? shownValue(attribute, value) : null}
        {...(type === "INTEGER" ? { precision: 0 } : {})}
        {...unitSuffix(attribute)}
        onChange={(next) => onChange(next === null ? undefined : storedValue(attribute, next))}
      />
    );
  return (
    <Input
      aria-label="取值"
      style={{ width: 160 }}
      value={String(value ?? "")}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

function ManyInput({
  attribute,
  value,
  onChange,
}: {
  attribute: Attribute;
  value: unknown;
  onChange: (v: unknown) => void;
}) {
  const type = scalarOf(attribute);
  const values = Array.isArray(value) ? value : [];
  const enumOptions: { value: string | boolean; label: string }[] | undefined = attribute.enum_values?.map((entry) => ({
    value: entry.value,
    label: entry.title,
  }));
  const options =
    enumOptions ??
    (type === "BOOLEAN"
      ? [
          { value: true, label: "是" },
          { value: false, label: "否" },
        ]
      : undefined);
  return (
    <Select
      aria-label="取值"
      mode={options ? "multiple" : "tags"}
      style={{ minWidth: 200 }}
      value={NUMERIC.has(type) ? values.map((v) => (typeof v === "number" ? shownValue(attribute, v) : v)) : values}
      options={options ?? []}
      {...(options ? {} : { tokenSeparators: [",", "，", " "] })}
      onChange={(next: unknown[]) =>
        onChange(
          NUMERIC.has(type)
            ? next
                .map(Number)
                .filter((n) => Number.isFinite(n))
                .map((n) => storedValue(attribute, n))
            : next,
        )
      }
    />
  );
}

function BoundsInput({
  value,
  integer,
  attribute,
  onChange,
}: {
  value: unknown;
  integer: boolean;
  /** 按属性口径显示与输入（比例 ×100）；长度区间不传。 */
  attribute?: Attribute;
  onChange: (v: unknown) => void;
}) {
  const bounds = typeof value === "object" && value !== null ? (value as { min?: number; max?: number }) : {};
  const shown = (n: number | undefined) => (n === undefined ? null : attribute ? shownValue(attribute, n) : n);
  const set = (key: "min" | "max", next: number | null) => {
    const { [key]: _, ...rest } = bounds;
    onChange(next === null ? rest : { ...rest, [key]: attribute ? storedValue(attribute, next) : next });
  };
  const suffix = attribute ? unitSuffix(attribute) : {};
  return (
    <Flex align="center" gap={4}>
      <InputNumber
        aria-label="下限"
        placeholder="不限"
        value={shown(bounds.min)}
        {...(integer ? { precision: 0 } : {})}
        {...suffix}
        onChange={(n) => set("min", n)}
      />
      <Typography.Text type="secondary">至</Typography.Text>
      <InputNumber
        aria-label="上限"
        placeholder="不限"
        value={shown(bounds.max)}
        {...(integer ? { precision: 0 } : {})}
        {...suffix}
        onChange={(n) => set("max", n)}
      />
    </Flex>
  );
}

/** Edits a rule's value by its attribute's type and the op (ADR-0023 §3 value shapes). */
function ValueEditor({ fieldData, operator, value, handleOnChange }: ValueEditorProps) {
  const attribute = (fieldData as FieldData | undefined)?.attribute;
  if (attribute === undefined) return null;
  const op = operator as ConditionOp;
  if (op === "EXISTS") return null;
  if (op === "RANGE")
    return (
      <BoundsInput
        value={value}
        integer={attribute.type === "INTEGER"}
        attribute={attribute}
        onChange={handleOnChange}
      />
    );
  if (op === "LENGTH") return <BoundsInput value={value} integer onChange={handleOnChange} />;
  if (op === "IN" || op === "NOT_IN")
    return <ManyInput attribute={attribute} value={value} onChange={handleOnChange} />;
  return <ScalarInput attribute={attribute} value={value} onChange={handleOnChange} />;
}

/** The builder's shape, handed to the controls through react-querybuilder's `context`. */
interface Shape {
  readonly flat: boolean;
  readonly maxGroups: number;
}

// Two levels only: the root holds groups (or, when flat, the conditions); a group holds conditions.
function AddRule(props: ActionWithRulesAndAddersProps) {
  const { flat } = props.context as Shape;
  return flat || props.level === 1 ? <AntDActionElement {...props} type="dashed" size="small" /> : null;
}

function AddGroup(props: ActionWithRulesAndAddersProps) {
  const { flat, maxGroups } = props.context as Shape;
  return !flat && props.level === 0 && (props.rules?.length ?? 0) < maxGroups ? (
    <AntDActionElement {...props} type="dashed" size="small" />
  ) : null;
}

/** Removing a condition or a group: a quiet text button, not a primary one. */
const Remove = (props: ActionWithRulesAndAddersProps) => <AntDActionElement {...props} type="text" size="small" />;

/** The fixed joiner between rules and groups: a word, not a choice. */
const Joiner = ({ value }: CombinatorSelectorProps) => (
  <Typography.Text type="secondary">{value === "or" ? "或" : "且"}</Typography.Text>
);

/** 被拒位置上的规则，按 react-querybuilder 给它们的 id。 */
function markInvalid(query: RuleGroupTypeAny, invalid: readonly (readonly [number, number])[], flat: boolean) {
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
