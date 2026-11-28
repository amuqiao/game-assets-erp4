// The Job type manual's input field table (ADR-0036 §2 「入参字段表」): one row per top-level property of the params
// schema. It reads one level only and leaves nested shapes to the raw schema shown beside it; the parameter form's
// full schema walk is `ParamsForm` (ADR-0032 §2, M2).
import { formatRange } from "../../lib/format.ts";

export interface SchemaField {
  readonly name: string;
  readonly title: string | null;
  readonly type: string;
  readonly required: boolean;
  /** Bounds and choices in one readable line, e.g. `0–1000`, `1–50 项`. */
  readonly constraints: string | null;
  readonly description: string | null;
  /** `x-ref` kind when the field refers to an item, a grade or evidence. */
  readonly ref: string | null;
}

type Schema = Readonly<Record<string, unknown>>;

const isSchema = (value: unknown): value is Schema =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const str = (value: unknown): string | null => (typeof value === "string" ? value : null);
const num = (value: unknown): number | null => (typeof value === "number" ? value : null);

const TYPE_WORDS: Readonly<Record<string, string>> = {
  string: "文本",
  integer: "整数",
  number: "数字",
  boolean: "是否",
  object: "对象",
  array: "列表",
  null: "空",
};

function typeOf(schema: Schema): string {
  if (Array.isArray(schema.oneOf) && schema.oneOf.every((option) => isSchema(option) && "const" in option))
    return "选项";
  const type = schema.type;
  const names = (Array.isArray(type) ? type : [type]).flatMap((t) =>
    typeof t === "string" ? [TYPE_WORDS[t] ?? t] : [],
  );
  if (type === "array" && isSchema(schema.items)) return `${typeOf(schema.items)}列表`;
  return names.length > 0 ? names.join(" 或 ") : "任意";
}

function constraintsOf(schema: Schema): string | null {
  const parts = [
    formatRange(num(schema.minimum), num(schema.maximum)),
    formatRange(num(schema.minLength), num(schema.maxLength), "字"),
    formatRange(num(schema.minItems), num(schema.maxItems), "项"),
  ];
  if (isSchema(schema.items)) parts.push(formatRange(num(schema.items.minimum), num(schema.items.maximum)));
  if (Array.isArray(schema.oneOf))
    parts.push(
      schema.oneOf
        .flatMap((option) => (isSchema(option) ? [str(option.title) ?? String(option.const)] : []))
        .join(" / "),
    );
  const text = parts.filter((part): part is string => part !== null && part !== "");
  return text.length > 0 ? text.join("，") : null;
}

export function schemaFields(schema: Schema): SchemaField[] {
  const properties = isSchema(schema.properties) ? schema.properties : {};
  const required = new Set(Array.isArray(schema.required) ? schema.required.filter((r) => typeof r === "string") : []);
  return Object.entries(properties).flatMap(([name, property]) => {
    if (!isSchema(property)) return [];
    const ref = isSchema(property["x-ref"]) ? str(property["x-ref"].kind) : null;
    return [
      {
        name,
        title: str(property.title),
        type: typeOf(property),
        required: required.has(name),
        constraints: constraintsOf(property),
        description: str(property.description),
        ref,
      },
    ];
  });
}
