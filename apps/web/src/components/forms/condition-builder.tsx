// The condition builder (ADR-0033, white-listed in ADR-0032 §2): react-querybuilder with its antd controls, pressed into
// the contract's two levels — groups joined by 「或」, conditions inside a group joined by 「且」, no deeper nesting
// (`flat`: one group at the root, for item queries). Fields come from the product's attribute declarations (with source
// role paths), ops are limited by attribute type, and values are edited by type (numbers, enum choices, ranges). The
// result goes out as condition groups, or as the reason it is incomplete.
import { AntDActionElement, antdTranslations, QueryBuilderAntD } from "@react-querybuilder/antd";
import { Flex, Input, InputNumber, Select, Typography } from "antd";
import { useState } from "react";
import {
  type ActionWithRulesAndAddersProps,
  type CombinatorSelectorProps,
  type Field,
  QueryBuilder,
  type RuleGroupType,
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
        value={typeof value === "number" ? value : null}
        {...(type === "INTEGER" ? { precision: 0 } : {})}
        onChange={(next) => onChange(next ?? undefined)}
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
      value={values}
      options={options ?? []}
      {...(options ? {} : { tokenSeparators: [",", "，", " "] })}
      onChange={(next: unknown[]) =>
        onChange(NUMERIC.has(type) ? next.map(Number).filter((n) => Number.isFinite(n)) : next)
      }
    />
  );
}

function BoundsInput({
  value,
  integer,
  onChange,
}: {
  value: unknown;
  integer: boolean;
  onChange: (v: unknown) => void;
}) {
  const bounds = typeof value === "object" && value !== null ? (value as { min?: number; max?: number }) : {};
  const set = (key: "min" | "max", next: number | null) => {
    const { [key]: _, ...rest } = bounds;
    onChange(next === null ? rest : { ...rest, [key]: next });
  };
  return (
    <Flex align="center" gap={4}>
      <InputNumber
        aria-label="下限"
        placeholder="不限"
        value={bounds.min ?? null}
        {...(integer ? { precision: 0 } : {})}
        onChange={(n) => set("min", n)}
      />
      <Typography.Text type="secondary">至</Typography.Text>
      <InputNumber
        aria-label="上限"
        placeholder="不限"
        value={bounds.max ?? null}
        {...(integer ? { precision: 0 } : {})}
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
    return <BoundsInput value={value} integer={attribute.type === "INTEGER"} onChange={handleOnChange} />;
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

export function ConditionBuilder({ fields, initial, onChange, flat = false, maxGroups = 8 }: ConditionBuilderProps) {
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
