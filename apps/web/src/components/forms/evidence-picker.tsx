// The evidence picker (ADR-0033, ADR-0032 §2): the field of an `x-ref IMAGE_EVIDENCE` parameter, showing the chosen evidence;
// its dialog is a thumbnail grid of the game's live evidence, newest first, narrowed to one Job tree by the root's id.
// It takes data, never fetches: the page reads M1 for the query and the chosen evidence by id; images are M2 URLs.
import { CloseCircleFilled } from "@ant-design/icons";
import { Alert, Button, Card, Empty, Flex, Input, Modal, Pagination, Skeleton, Typography, theme } from "antd";
import { useState } from "react";
import type { Evidence } from "../../api/queries/images.ts";
import { formatAbsolute, shortCode } from "../../lib/format.ts";

export interface EvidencePickerQuery {
  /** The root Job whose tree's evidence is listed; "" for all of the game's. */
  readonly rootJobId: string;
  readonly page: number;
}

export interface EvidencePickerProps {
  readonly id: string;
  readonly value: string | undefined;
  readonly onChange: (evidenceId: string | undefined) => void;
  /** The chosen evidence (read by id): undefined while loading, null when it has expired or does not exist. */
  readonly chosen: Evidence | null | undefined;
  /** The dialog's rows for `query`; the page fetches them while the dialog is open (`onOpenChange`). */
  readonly rows: { readonly items: readonly Evidence[]; readonly total: number } | undefined;
  readonly loading: boolean;
  /** A failed read of the rows or of the chosen evidence, by its title. */
  readonly error: string | null;
  readonly query: EvidencePickerQuery;
  readonly onQuery: (query: EvidencePickerQuery) => void;
  readonly imageUrl: (evidenceId: string) => string;
  readonly onOpenChange: (open: boolean) => void;
  readonly disabled?: boolean;
}

export const EVIDENCE_PAGE_SIZE = 24;

export function EvidencePicker(props: EvidencePickerProps) {
  const { token } = theme.useToken();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(props.query.rootJobId);
  const { query, onQuery, value, chosen } = props;
  const toggle = (next: boolean) => {
    setOpen(next);
    props.onOpenChange(next);
  };
  const pick = (evidenceId: string) => {
    props.onChange(evidenceId);
    toggle(false);
  };
  const image = (evidenceId: string, size: number | "100%") => (
    <img
      src={props.imageUrl(evidenceId)}
      alt={`证据 ${shortCode(evidenceId)}`}
      style={{ width: size, aspectRatio: "1", objectFit: "cover", display: "block" }}
    />
  );
  return (
    <>
      <Flex align="center" gap="small">
        {value === undefined ? (
          <Typography.Text type="secondary">未选择</Typography.Text>
        ) : props.error !== null && chosen === undefined ? (
          <Typography.Text type="danger">{props.error}</Typography.Text>
        ) : chosen === undefined ? (
          <Skeleton.Input active size="small" />
        ) : chosen === null ? (
          <Typography.Text type="danger">证据 {shortCode(value)} 已过期或不存在</Typography.Text>
        ) : (
          <Flex align="center" gap="small">
            {image(chosen.id, 40)}
            <Typography.Text strong>证据 {shortCode(chosen.id)}</Typography.Text>
          </Flex>
        )}
        <Button id={props.id} disabled={props.disabled === true} onClick={() => toggle(true)}>
          {value === undefined ? "选择证据" : "更换"}
        </Button>
        {value === undefined || props.disabled ? null : (
          <Button
            type="text"
            size="small"
            aria-label="清除选择"
            icon={<CloseCircleFilled />}
            onClick={() => props.onChange(undefined)}
          />
        )}
      </Flex>
      <Modal open={open} title="选择候选图证据" width={760} footer={null} onCancel={() => toggle(false)}>
        <Flex vertical gap="middle">
          <Input.Search
            aria-label="按根 Job 筛选"
            allowClear
            placeholder="粘贴根 Job 的完整 id，只看这棵 Job 树买的图"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onSearch={(next) => onQuery({ rootJobId: next.trim(), page: 1 })}
          />
          {props.error !== null ? (
            <Alert type="error" showIcon title={props.error} />
          ) : props.rows === undefined ? (
            <Skeleton active paragraph={{ rows: 4 }} />
          ) : props.rows.items.length === 0 ? (
            <Empty description={query.rootJobId ? "这棵 Job 树没有未过期的证据" : "还没有未过期的证据"} />
          ) : (
            <section
              aria-label="可选的证据"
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
                  aria-label={`证据 ${shortCode(row.id)}`}
                  aria-selected={row.id === value}
                  cover={image(row.id, "100%")}
                  style={row.id === value ? { borderColor: token.colorPrimary } : {}}
                  onClick={() => pick(row.id)}
                  onKeyDown={(event) => event.key === "Enter" && pick(row.id)}
                >
                  <Flex vertical gap={2}>
                    <Typography.Text strong>证据 {shortCode(row.id)}</Typography.Text>
                    <Typography.Text type="secondary" style={{ fontSize: token.fontSizeSM }}>
                      Job {shortCode(row.job_id)} · {formatAbsolute(row.created_at)}
                    </Typography.Text>
                  </Flex>
                </Card>
              ))}
            </section>
          )}
          <Flex justify="flex-end">
            <Pagination
              size="small"
              current={query.page}
              pageSize={EVIDENCE_PAGE_SIZE}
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
