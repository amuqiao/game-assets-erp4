// The item picker (ADR-0033 选件器, white-listed in ADR-0032 §2): a field showing the chosen item (thumbnail and name)
// that opens a dialog with a thumbnail grid of the referenced product's items, a name search and a grade filter. It takes
// data, it never fetches: the page reads `items:search` for the dialog's query and the chosen item by id.
import { CloseCircleFilled, SearchOutlined } from "@ant-design/icons";
import { Button, Card, Empty, Flex, Input, Modal, Pagination, Select, Skeleton, Typography, theme } from "antd";
import { type ReactNode, useState } from "react";
import type { ItemRow } from "../../api/queries/items.ts";

export interface PickerQuery {
  readonly q: string;
  readonly grade: string | undefined;
  readonly page: number;
}

export interface ItemPickerProps {
  readonly id: string;
  readonly value: string | undefined;
  readonly onChange: (itemId: string | undefined) => void;
  /** The chosen item (read by id), or null while it is loading. */
  readonly chosen: { readonly title: string; readonly thumb: ReactNode } | null;
  readonly productTitle: string;
  /** The dialog's rows for `query`; the page fetches them while the dialog is open (`onOpenChange`). */
  readonly rows: { readonly items: readonly ItemRow[]; readonly total: number } | undefined;
  readonly loading: boolean;
  readonly query: PickerQuery;
  readonly onQuery: (query: PickerQuery) => void;
  /** 产品的档位；不分级的产品为 null，弹窗不显示档位筛选与档位标签（ADR-0034 §2）。 */
  readonly grades: readonly { readonly value: string; readonly label: string }[] | null;
  readonly renderThumb: (row: ItemRow) => ReactNode;
  readonly renderGrade: (row: ItemRow) => ReactNode;
  readonly onOpenChange: (open: boolean) => void;
  readonly disabled?: boolean;
}

export const PICKER_PAGE_SIZE = 24;

export function ItemPicker(props: ItemPickerProps) {
  const { token } = theme.useToken();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(props.query.q);
  const toggle = (next: boolean) => {
    setOpen(next);
    props.onOpenChange(next);
  };
  const { query, onQuery } = props;
  return (
    <>
      <Flex align="center" gap="small">
        {props.value === undefined ? (
          <Typography.Text type="secondary">未选择</Typography.Text>
        ) : props.chosen === null ? (
          <Skeleton.Input active size="small" />
        ) : (
          <Flex align="center" gap="small">
            {props.chosen.thumb}
            <Typography.Text strong>{props.chosen.title}</Typography.Text>
          </Flex>
        )}
        <Button id={props.id} disabled={props.disabled === true} onClick={() => toggle(true)}>
          {props.value === undefined ? `选择${props.productTitle}` : "更换"}
        </Button>
        {props.value === undefined || props.disabled ? null : (
          <Button
            type="text"
            size="small"
            aria-label="清除选择"
            icon={<CloseCircleFilled />}
            onClick={() => props.onChange(undefined)}
          />
        )}
      </Flex>
      <Modal open={open} title={`选择${props.productTitle}`} width={760} footer={null} onCancel={() => toggle(false)}>
        <Flex vertical gap="middle">
          <Flex gap="small" wrap>
            <Input
              aria-label="搜索件"
              allowClear
              prefix={<SearchOutlined />}
              placeholder="搜索名称或短码"
              style={{ width: 240 }}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onPressEnter={() => onQuery({ ...query, q: draft.trim(), page: 1 })}
              onClear={() => onQuery({ ...query, q: "", page: 1 })}
            />
            {props.grades === null ? null : (
              <Select<string>
                aria-label="按档位筛选"
                allowClear
                placeholder="档位"
                style={{ minWidth: 140 }}
                value={query.grade ?? null}
                options={[...props.grades]}
                onChange={(grade) => onQuery({ ...query, grade: grade ?? undefined, page: 1 })}
              />
            )}
          </Flex>
          {props.rows === undefined ? (
            <Skeleton active paragraph={{ rows: 4 }} />
          ) : props.rows.items.length === 0 ? (
            <Empty description={query.q || query.grade ? "没有符合条件的件" : `还没有${props.productTitle}`} />
          ) : (
            <section
              aria-label="可选的件"
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fill, minmax(128px, 1fr))",
                gap: token.marginSM,
                opacity: props.loading ? 0.6 : 1,
              }}
            >
              {props.rows.items.map((row) => (
                <Card
                  key={row.id}
                  size="small"
                  hoverable
                  tabIndex={0}
                  aria-selected={row.id === props.value}
                  cover={props.renderThumb(row)}
                  style={row.id === props.value ? { borderColor: token.colorPrimary } : {}}
                  onClick={() => {
                    props.onChange(row.id);
                    toggle(false);
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter") return;
                    props.onChange(row.id);
                    toggle(false);
                  }}
                >
                  <Flex vertical gap={2}>
                    <Typography.Text strong ellipsis={{ tooltip: row.title }}>
                      {row.title}
                    </Typography.Text>
                    {props.grades === null ? null : <div>{props.renderGrade(row)}</div>}
                  </Flex>
                </Card>
              ))}
            </section>
          )}
          <Flex justify="flex-end">
            <Pagination
              size="small"
              current={query.page}
              pageSize={PICKER_PAGE_SIZE}
              total={props.rows?.total ?? 0}
              hideOnSinglePage
              showSizeChanger={false}
              onChange={(page) => onQuery({ ...query, page })}
            />
          </Flex>
        </Flex>
      </Modal>
    </>
  );
}
