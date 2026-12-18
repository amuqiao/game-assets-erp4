// The item library's batch actions that need no endpoint of their own (ADR-0036 §2 素材库, ADR-0031 §4): 对比 lays 2–4
// selected items side by side (read with one `items:search { id[] }`), 导出 CSV writes the selected items' attribute
// sheet in the browser (the same read plus the product's attribute declarations; cells guarded against formula
// injection). 下载原件 submits the originals' ZIP as an `items:export` Job and watches it (I10); 删除 moves the items into
// the recycle bin (I9), enabled while a selected item's `actions.delete` allows it, and lists every refused item with
// its reason and holders, keeping only those selected.
import { DeleteOutlined, DiffOutlined, DownloadOutlined, FileZipOutlined } from "@ant-design/icons";
import type { components } from "@erp4/api-types";
import { Alert, App, Button, Modal, Popconfirm, Skeleton, Table, Tooltip, Typography } from "antd";
import { type ReactNode, useState } from "react";
import { errorTitle } from "../../api/client.ts";
import {
  type BatchDeleteResult,
  fetchItemsByIds,
  type GradeLadder,
  type ItemRow,
  MAX_IDS,
  useBatchDeleteItems,
  useExportItems,
  useItemsByIds,
} from "../../api/queries/items.ts";
import { isModelProduct } from "../../api/queries/model-renders.ts";
import { FrameCompare } from "../../components/content/frame-compare.tsx";
import { AttributeValueView } from "../../components/item/attribute-column.tsx";
import { GradeTag, hasGradeLadder, ItemThumb } from "../../components/item/item-thumb.tsx";
import { BatchOutcome, batchBlocked, isFailure } from "../../components/list/batch-bar.tsx";
import type { Selection } from "../../components/list/use-selection.ts";
import { RESERVED_GRADES } from "../../dicts/index.ts";
import { isRatio } from "../../lib/attribute-number.ts";
import { audioCoverOf } from "../../lib/audio.ts";
import { type CsvValue, downloadText, toCsv } from "../../lib/csv.ts";
import { formatAbsolute } from "../../lib/format.ts";
import { stripFramesOf } from "../../lib/frames.ts";
import { itemContentUrl } from "../../lib/urls.ts";
import { ExportDialog } from "./export-dialog.tsx";
import { ModelBatchActions } from "./model-batch.tsx";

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
    ...(hasGradeLadder(ladder)
      ? [{ key: "grade", label: "档位", render: (item: ItemRow) => <GradeTag grade={item.grade} ladder={ladder} /> }]
      : []),
    ...product.attributes
      .filter((attribute) => attribute.name !== product.title_attribute)
      .map((attribute) => ({
        key: attribute.name,
        label: attribute.title,
        render: (item: ItemRow) => <AttributeValueView attribute={attribute} value={item.attributes[attribute.name]} />,
      })),
    { key: "created_at", label: "创建时间", render: (item) => formatAbsolute(item.created_at) },
  ];
  // 横条原件（`media.frames`）在属性表上方同步并排播放（ADR-0042 §12）。
  const strips = ordered.flatMap((item) => {
    const strip = stripFramesOf(product, item.attributes);
    // 分层的横条（层按行叠放）不并排播放：各帧的高包含了全部层。
    return strip === null || strip.layers !== null
      ? []
      : [{ key: item.id, title: item.title, src: itemContentUrl(gameId, item.id), ...strip }];
  });
  return (
    <Modal open title={`对比 ${ids.length} 件${product.title}`} width={960} footer={null} onCancel={onClose}>
      {items.isError ? (
        <Alert type="error" showIcon title={errorTitle(items.error)} />
      ) : items.isPending ? (
        <Skeleton active paragraph={{ rows: 6 }} />
      ) : (
        <>
          {strips.length === 0 ? null : <FrameCompare strips={strips} />}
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
                    <ItemThumb
                      gameId={gameId}
                      thumbnail={item.thumbnail}
                      product={product}
                      alt={item.title}
                      size={32}
                      audio={audioCoverOf(gameId, item, product)}
                    />
                    <span>{item.title}</span>
                  </div>
                ),
                render: (_: unknown, row: CompareRow) => row.render(item),
              })),
            ]}
          />
        </>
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

/** 选中件的属性表：名称、短码、档位（产品分级时）、全部属性（声明顺序）、创建时间。 */
export function attributeSheet(rows: readonly ItemRow[], product: Product, ladder: GradeLadder | undefined): string {
  const grade = (id: string) => RESERVED_GRADES[id]?.title ?? ladder?.grades.find((g) => g.id === id)?.title ?? id;
  const attributes = product.attributes.filter((attribute) => attribute.name !== product.title_attribute);
  const graded = hasGradeLadder(ladder);
  return toCsv([
    [
      "名称",
      "id",
      ...(graded ? ["档位"] : []),
      ...attributes.map((a) =>
        a.unit === null ? a.title : isRatio(a) ? `${a.title}（0–1）` : `${a.title}（${a.unit}）`,
      ),
      "创建时间",
    ],
    ...rows.map((row) => [
      row.title,
      row.id,
      ...(graded ? [grade(row.grade)] : []),
      ...attributes.map((attribute) => cellOf(attribute, row.attributes[attribute.name])),
      row.created_at,
    ]),
  ]);
}

/** Most items one batch delete or one ZIP takes (ADR-0009 §4, ADR-0040 I9 / I10). */
export const MAX_BATCH = 200;

export function ItemBatchActions({
  gameId,
  selection,
  product,
  ladder,
}: {
  readonly gameId: string;
  readonly selection: Selection<ItemRow>;
  readonly product: Product;
  readonly ladder: GradeLadder | undefined;
}) {
  const { message } = App.useApp();
  const ids = selection.keys;
  const [comparing, setComparing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [zipJob, setZipJob] = useState<{ readonly id: string; readonly count: number } | null>(null);
  const [outcome, setOutcome] = useState<{ results: BatchDeleteResult[]; names: Map<string, string> } | null>(null);
  const remove = useBatchDeleteItems(gameId);
  const zip = useExportItems(gameId);
  const deleteBlocked = batchBlocked(
    selection.rows.map((row) => row.actions.delete),
    MAX_BATCH,
  );
  const deleteAll = () => {
    const names = new Map(selection.rows.map((row) => [row.id, row.title]));
    remove.mutate(ids, {
      onSuccess: (results) => {
        setOutcome({ results, names });
        selection.onChange(results.filter(isFailure).map((entry) => entry.id));
      },
      onError: (error) => void message.error(errorTitle(error)),
    });
  };
  const downloadZip = () =>
    zip.mutate(ids, {
      onSuccess: (job) => setZipJob({ id: job.id, count: ids.length }),
      onError: (error) => void message.error(errorTitle(error)),
    });
  const modelSelection = selection.rows.map((row) => ({ id: row.id, title: row.title }));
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
      {isModelProduct(product) ? <ModelBatchActions gameId={gameId} models={modelSelection} /> : null}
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
      <Tooltip title={ids.length > MAX_BATCH ? `一次最多下载 ${MAX_BATCH} 件` : null}>
        <span>
          <Button
            icon={<FileZipOutlined />}
            loading={zip.isPending}
            disabled={ids.length > MAX_BATCH}
            onClick={downloadZip}
          >
            下载原件
          </Button>
        </span>
      </Tooltip>
      {deleteBlocked === null ? (
        <Popconfirm
          title={`删除所选 ${ids.length} 件？`}
          description="移入回收站，可在「回收站」恢复。"
          okText="删除"
          okButtonProps={{ danger: true }}
          cancelText="不删除"
          onConfirm={deleteAll}
        >
          <Button danger icon={<DeleteOutlined />} loading={remove.isPending}>
            删除
          </Button>
        </Popconfirm>
      ) : (
        <Tooltip title={deleteBlocked}>
          <span>
            <Button danger icon={<DeleteOutlined />} disabled>
              删除
            </Button>
          </span>
        </Tooltip>
      )}
      <BatchOutcome
        title="删除结果"
        results={outcome?.results ?? null}
        nameOf={(id) => outcome?.names.get(id) ?? id}
        onClose={() => setOutcome(null)}
      />
      {zipJob === null ? null : (
        <ExportDialog gameId={gameId} jobId={zipJob.id} count={zipJob.count} onClose={() => setZipJob(null)} />
      )}
      {comparing ? (
        <CompareModal gameId={gameId} ids={ids} product={product} ladder={ladder} onClose={() => setComparing(false)} />
      ) : null}
    </>
  );
}
