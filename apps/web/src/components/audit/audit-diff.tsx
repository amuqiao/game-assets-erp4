// A record's before / after (ADR-0021 §3, white-listed in ADR-0032 §2 as `AuditDiff`): one row per changed field, as
// the server computed it (`changes[]`: a JSON Pointer, the value before and after; a list that changed is one row with
// the whole list on each side). The pointer reads as its field names joined by 「 › 」; a value absent on one side (a
// creation, a deletion) reads 「（无）」; text, numbers and booleans read as themselves, lists and objects as compact JSON,
// cut to one line with the whole value on hover.
import { Table, Typography, theme } from "antd";
import type { AuditChange } from "../../api/queries/audit.ts";

/** A JSON Pointer (RFC 6901) as the path of field names, e.g. `/slots/0/title` → `slots › 0 › title`. */
export function pointerPath(pointer: string): string {
  if (pointer === "") return "（整个对象）";
  return pointer
    .slice(1)
    .split("/")
    .map((part) => part.replace(/~1/g, "/").replace(/~0/g, "~"))
    .join(" › ");
}

/** A value as one line of text; null when absent. */
export function valueText(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value === "string") return value;
  if (typeof value === "boolean") return value ? "是" : "否";
  if (typeof value === "number") return String(value);
  return JSON.stringify(value);
}

function Value({ value, removed }: { readonly value: unknown; readonly removed: boolean }) {
  const { token } = theme.useToken();
  const text = valueText(value);
  if (text === null) return <Typography.Text type="secondary">（无）</Typography.Text>;
  return (
    <Typography.Text
      ellipsis={{ tooltip: text }}
      style={{
        background: removed ? token.colorErrorBg : token.colorSuccessBg,
        padding: "0 4px",
        borderRadius: token.borderRadiusSM,
      }}
    >
      {text}
    </Typography.Text>
  );
}

export function AuditDiff({ changes }: { readonly changes: readonly AuditChange[] }) {
  if (changes.length === 0) return <Typography.Text type="secondary">这条记录没有字段变化</Typography.Text>;
  return (
    <Table<AuditChange>
      aria-label="前后差异"
      size="small"
      pagination={false}
      tableLayout="fixed"
      rowKey={(change) => change.path}
      dataSource={[...changes]}
      columns={[
        {
          key: "path",
          title: "字段",
          width: "28%",
          render: (_, change) => <Typography.Text code>{pointerPath(change.path)}</Typography.Text>,
        },
        {
          key: "before",
          title: "之前",
          render: (_, change) => <Value value={change.before} removed />,
        },
        {
          key: "after",
          title: "之后",
          render: (_, change) => <Value value={change.after} removed={false} />,
        },
      ]}
    />
  );
}
