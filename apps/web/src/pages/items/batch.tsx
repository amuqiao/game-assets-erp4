// The item library's batch actions that need no endpoint of their own (ADR-0036 §2 素材库, ADR-0031 §4): 对比 lays 2–4
// selected items side by side (read with one `items:search { id[] }`), 导出 CSV writes the selected items' attribute
// sheet in the browser (the same read plus the product's attribute declarations; cells guarded against formula
// injection). Batch delete and the original-file ZIP arrive with their endpoints (M5).
import { DiffOutlined, DownloadOutlined } from "@ant-design/icons";
import type { components } from "@erp4/api-types";
import { Alert, App, Button, Modal, Skeleton, Table, Tooltip, Typography } from "antd";
import { type ReactNode, useState } from "react";
import { errorTitle } from "../../api/client.ts";
import { fetchItemsByIds, type GradeLadder, type ItemRow, MAX_IDS, useItemsByIds } from "../../api/queries/items.ts";
import { AttributeValueView } from "../../components/item/attribute-column.tsx";
import { GradeTag, ItemThumb } from "../../components/item/item-thumb.tsx";
import { RESERVED_GRADES } from "../../dicts/index.ts";
import { type CsvValue, downloadText, toCsv } from "../../lib/csv.ts";
import { formatAbsolute } from "../../lib/format.ts";

type Product = components["schemas"]["Product"];
type Attribute = components["schemas"]["AttributeDeclaration"];
type AttributeValue = components["schemas"]["AttributeValue"];

export const COMPARE_MIN = 2;
export const COMPARE_MAX = 4;

interface CompareRow {
  readonly key: string;
  readonly label: string;
  readonly render: (item: ItemRow) => ReactNode;
}

function CompareModal({
  gameId,
  ids,
  product,
  ladder,
  onClose,
}: {
  readonly gameId: string;
  readonly ids: readonly string[];
  readonly product: Product;
  readonly ladder: GradeLadder | undefined;
  readonly onClose: () => void;
}) {
  const items = useItemsByIds(gameId, ids);
  const ordered = items.data ? ids.flatMap((id) => items.data.get(id) ?? []) : [];
  const rows: CompareRow[] = [
    { key: "grade", label: "档位", render: (item) => <GradeTag grade={item.grade} ladder={ladder} /> },
    ...product.attributes
      .filter((attribute) => attribute.name !== product.title_attribute)
      .map((attribute) => ({
        key: attribute.name,
        label: attribute.title,
        render: (item: ItemRow) => <AttributeValueView attribute={attribute} value={item.attributes[attribute.name]} />,
      })),
    { key: "created_at", label: "创建时间", render: (item) => formatAbsolute(item.created_at) },
  ];
  return (
    <Modal open title={`对比 ${ids.length} 件${product.title}`} width={960} footer={null} onCancel={onClose}>
      {items.isError ? (
        <Alert type="error" showIcon title={errorTitle(items.error)} />
      ) : items.isPending ? (
        <Skeleton active paragraph={{ rows: 6 }} />
      ) : (
        <Table<CompareRow>
          size="small"
          bordered
          pagination={false}
          rowKey="key"
          dataSource={rows}
          columns={[
            { key: "label", title: "", render: (_, row) => <Typography.Text strong>{row.label}</Typography.Text> },
            ...ordered.map((item) => ({
              key: item.id,
              title: (
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <ItemThumb gameId={gameId} thumbnail={item.thumbnail} product={product} alt={item.title} size={32} />
                  <span>{item.title}</span>
                </div>
              ),
              render: (_: unknown, row: CompareRow) => row.render(item),
            })),
          ]}
        />
      )}
    </Modal>
  );
}

/** A value as one CSV cell: enum titles, lists joined by 「、」, numbers as numbers. */
function cellOf(attribute: Attribute, value: AttributeValue | undefined): CsvValue {
  if (value === undefined) return null;
  const word = (entry: string | number) =>
    attribute.enum_values?.find((choice) => choice.value === entry)?.title ?? String(entry);
  if (Array.isArray(value)) return value.map(word).join("、");
  if (typeof value === "boolean" || typeof value === "number") return value;
  return attribute.type === "ENUM" || attribute.item_type === "ENUM" ? word(value) : value;
}

/** The attribute sheet of `rows`: name, short code, grade, then every attribute in declaration order. */
export function attributeSheet(rows: readonly ItemRow[], product: Product, ladder: GradeLadder | undefined): string {
  const grade = (id: string) => RESERVED_GRADES[id]?.title ?? ladder?.grades.find((g) => g.id === id)?.title ?? id;
  const attributes = product.attributes.filter((attribute) => attribute.name !== product.title_attribute);
  return toCsv([
    [
      "名称",
      "id",
      "档位",
      ...attributes.map((a) => (a.unit === null ? a.title : `${a.title}（${a.unit}）`)),
      "创建时间",
    ],
    ...rows.map((row) => [
      row.title,
      row.id,
      grade(row.grade),
      ...attributes.map((attribute) => cellOf(attribute, row.attributes[attribute.name])),
      row.created_at,
    ]),
  ]);
}

export function ItemBatchActions({
  gameId,
  ids,
  product,
  ladder,
}: {
  readonly gameId: string;
  readonly ids: readonly string[];
  readonly product: Product;
  readonly ladder: GradeLadder | undefined;
}) {
  const { message } = App.useApp();
  const [comparing, setComparing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const canCompare = ids.length >= COMPARE_MIN && ids.length <= COMPARE_MAX;
  const exportCsv = async () => {
    setExporting(true);
    try {
      const rows = await fetchItemsByIds(gameId, ids);
      const order = new Map(ids.map((id, index) => [id, index]));
      rows.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
      downloadText(attributeSheet(rows, product, ladder), `属性表-${product.title}-${rows.length}件.csv`, "text/csv");
    } catch (error) {
      void message.error(errorTitle(error));
    } finally {
      setExporting(false);
    }
  };
  return (
    <>
      <Tooltip title={canCompare ? null : `选 ${COMPARE_MIN}–${COMPARE_MAX} 件才能对比`}>
        <span>
          <Button icon={<DiffOutlined />} disabled={!canCompare} onClick={() => setComparing(true)}>
            对比
          </Button>
        </span>
      </Tooltip>
      <Tooltip title={ids.length > MAX_IDS ? `一次最多导出 ${MAX_IDS} 件` : null}>
        <span>
          <Button
            icon={<DownloadOutlined />}
            loading={exporting}
            disabled={ids.length > MAX_IDS}
            onClick={() => void exportCsv()}
          >
            导出 CSV
          </Button>
        </span>
      </Tooltip>
      {comparing ? (
        <CompareModal gameId={gameId} ids={ids} product={product} ladder={ladder} onClose={() => setComparing(false)} />
      ) : null}
    </>
  );
}
