// Game attributes in tables and details (ADR-0023 后果, ADR-0032 §2): `attributeColumn(attr)` is the one mapping from an
// attribute declaration to a table column — the only exception to 「每页显式列」, because a game's attributes are known
// only at run time. It is a column helper, not an engine: pages still assemble their columns themselves. Values render
// by type (ADR-0035 §2–§3): numbers right-aligned with grouping and unit, enums as category-coloured tags in
// declaration order, booleans as 是 / 否, lists item by item.
import type { components } from "@erp4/api-types";
import { Flex, Typography } from "antd";
import type { ReactNode } from "react";
import { attributeNumber } from "../../lib/attribute-number.ts";
import { descriptionOf } from "../../lib/audio.ts";
import type { ListColumn } from "../list-table.tsx";
import { StatusTag } from "../status-tag.tsx";

type Attribute = components["schemas"]["AttributeDeclaration"];
type Product = components["schemas"]["Product"];
type AttributeValue = components["schemas"]["AttributeValue"];

const NUMERIC = new Set<string>(["INTEGER", "DECIMAL"]);

function ScalarValue({
  attribute,
  type,
  value,
}: {
  readonly attribute: Attribute;
  readonly type: string;
  readonly value: string | number | boolean;
}) {
  if (type === "ENUM") {
    const index = attribute.enum_values?.findIndex((entry) => entry.value === value) ?? -1;
    const title = attribute.enum_values?.[index]?.title ?? String(value);
    return <StatusTag tone={{ kind: "enum", index: Math.max(index, 0) }}>{title}</StatusTag>;
  }
  if (typeof value === "boolean") return <>{value ? "是" : "否"}</>;
  if (typeof value === "number" && NUMERIC.has(type)) return <>{attributeNumber(attribute, value)}</>;
  return <>{String(value)}</>;
}

/** One attribute value as its type shows it; a missing value is an em dash. */
export function AttributeValueView({
  attribute,
  value,
}: {
  readonly attribute: Attribute;
  readonly value: AttributeValue | undefined;
}) {
  if (value === undefined) return <Typography.Text type="secondary">—</Typography.Text>;
  if (Array.isArray(value)) {
    const type = attribute.item_type ?? "STRING";
    if (value.length === 0) return <Typography.Text type="secondary">（空）</Typography.Text>;
    return (
      <Flex gap={4} wrap>
        {value.map((entry, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: list values may repeat and have no identity besides position
          <span key={index}>
            <ScalarValue attribute={attribute} type={type} value={entry} />
            {type === "ENUM" || index === value.length - 1 ? null : "、"}
          </span>
        ))}
      </Flex>
    );
  }
  return <ScalarValue attribute={attribute} type={attribute.type} value={value} />;
}

/** The column key of an attribute: `attr:<name>` (pages map it to `sort_attribute`). */
export const attributeColumnKey = (name: string): string => `attr:${name}`;

/** A table column for `attr`; scalar attributes can be sorted by the server (not lists, ADR-0007 §2). */
export function attributeColumn<T extends { readonly attributes: Readonly<Record<string, AttributeValue>> }>(
  attr: Attribute,
): ListColumn<T> {
  const numeric = NUMERIC.has(attr.type);
  return {
    key: attributeColumnKey(attr.name),
    title: attr.title,
    nowrap: attr.type !== "STRING" && attr.type !== "LIST",
    ...(numeric ? { align: "right" as const } : {}),
    ...(attr.type === "LIST" ? {} : { sorter: true }),
    render: (_: unknown, row: T) => <AttributeValueView attribute={attr} value={row.attributes[attr.name]} />,
  };
}

/**
 * The attribute columns a product's list offers — every attribute but the title — with the summary attributes first in
 * their declared order (ADR-0023 §2), and the ones shown until the user chooses: the summary attributes, or all of them
 * when the game declares none.
 */
export function listAttributes(product: Product): { readonly attributes: Attribute[]; readonly defaults: string[] } {
  const others = product.attributes.filter((attr) => attr.name !== product.title_attribute);
  const summary = product.summary_attributes;
  if (summary === null) return { attributes: others, defaults: others.map((attr) => attr.name) };
  const first = summary.map((name) => {
    const attr = others.find((a) => a.name === name);
    if (attr === undefined) throw new Error(`summary attribute ${name} is not an attribute of product ${product.id}`);
    return attr;
  });
  return { attributes: [...first, ...others.filter((attr) => !summary.includes(attr.name))], defaults: [...summary] };
}

/**
 * 卡片上的关键属性（ADR-0034 §2）：产品声明里 `key` 的属性，按表格默认列的顺序（`listAttributes`）取，枚举成彩色标签，
 * 数值与布尔拼成「名 值」用「 · 」隔开；缺值的不出，文本与列表不上卡片（名称已在卡上，列表放不下）。产品声明了
 * `description_attribute` 且这件填了描述时，次要文字（`line`）就是描述（ADR-0042 §12）。
 */
export function cardKeyAttributes(
  product: Product,
  attributes: Readonly<Record<string, AttributeValue>>,
): { readonly tags: ReactNode[]; readonly line: string } {
  const tags: ReactNode[] = [];
  const parts: string[] = [];
  for (const attribute of listAttributes(product).attributes) {
    const value = attributes[attribute.name];
    if (!attribute.key || value === undefined || Array.isArray(value)) continue;
    if (attribute.type === "ENUM")
      tags.push(<ScalarValue key={attribute.name} attribute={attribute} type="ENUM" value={value} />);
    else if (typeof value === "boolean") parts.push(`${attribute.title} ${value ? "是" : "否"}`);
    else if (typeof value === "number" && NUMERIC.has(attribute.type))
      parts.push(`${attribute.title} ${attributeNumber(attribute, value)}`);
  }
  return { tags, line: descriptionOf(product, attributes) ?? parts.join(" · ") };
}
