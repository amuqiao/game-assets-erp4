// 条件构建器的行编辑（ConditionBuilder 的一部分，ADR-0032 §2 白名单）：按属性类型与运算符编辑一个条件的取值
// （数字、枚举选项、多值、范围，ADR-0023 §3 的取值形状）。
import { Flex, Input, InputNumber, Select, Typography } from "antd";
import type { Field, ValueEditorProps } from "react-querybuilder";
import { shownValue, storedValue } from "../../lib/attribute-number.ts";
import type { ConditionField, ConditionOp } from "../../lib/conditions.ts";

type Attribute = ConditionField["attribute"];

/** react-querybuilder 的字段，带上产品的属性声明。 */
export interface FieldData extends Field {
  readonly attribute: Attribute;
}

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
export function ValueEditor({ fieldData, operator, value, handleOnChange }: ValueEditorProps) {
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
