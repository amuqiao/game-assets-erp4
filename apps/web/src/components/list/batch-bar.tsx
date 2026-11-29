// The bottom batch bar (ADR-0034 §3, white-listed in ADR-0032 §2; Pro's FooterToolbar): shown only while something is
// selected, stuck to the bottom of the page body (the scroll area), with the count, the batch actions and 「清除」.
// Every batch ends the same way (ADR-0009 §4, ADR-0034 §3): `BatchOutcome` lists the per-row results — a failed row with
// its problem's title and, for a refused deletion, its holders — and the page keeps only the failed rows selected.
import type { components } from "@erp4/api-types";
import { Button, Flex, Modal, Typography, theme } from "antd";
import type { ReactNode } from "react";
import { OBJECT_KIND } from "../../dicts/index.ts";

type ActionState = components["schemas"]["ActionState"];
type Problem = components["schemas"]["Problem"];

export interface BatchBarProps {
  readonly count: number;
  /** The batch actions; each reads the selected rows' `actions` or its own limits for being enabled. */
  readonly children: ReactNode;
  readonly onClear: () => void;
}

export function BatchBar({ count, children, onClear }: BatchBarProps) {
  const { token } = theme.useToken();
  if (count === 0) return null;
  return (
    <section
      aria-label="批量操作"
      style={{
        position: "sticky",
        bottom: 0,
        zIndex: 4,
        marginInline: -token.paddingMD,
        marginBottom: -token.paddingMD,
        padding: `${token.paddingSM}px ${token.paddingMD}px`,
        background: token.colorBgContainer,
        borderTop: `1px solid ${token.colorBorderSecondary}`,
        boxShadow: token.boxShadowTertiary,
      }}
    >
      <Flex align="center" justify="space-between" gap="middle" wrap>
        <Typography.Text>已选 {count} 项</Typography.Text>
        <Flex align="center" gap="small" wrap>
          {children}
          <Button type="link" onClick={onClear}>
            清除
          </Button>
        </Flex>
      </Flex>
    </section>
  );
}

/**
 * Why a batch action is disabled, or null: over the endpoint's limit, or no selected row allows it (the first row's
 * reason). One allowed row enables it; the server judges every row and the outcome lists the refused ones.
 */
export function batchBlocked(states: readonly ActionState[], limit: number): string | null {
  if (states.length > limit) return `一次最多 ${limit} 项`;
  if (states.some((state) => state.allowed)) return null;
  return states[0]?.reason ?? "所选各项都不能执行";
}

/** One row's result of a batch (a 207 entry, or the same shape built per call). */
export interface BatchEntry {
  readonly id: string;
  readonly status: number;
  readonly problem?: Problem;
}

export const isFailure = (entry: BatchEntry): boolean => entry.status >= 300;

export interface BatchOutcomeProps<E extends BatchEntry> {
  readonly title: string;
  /** The results to show; null keeps the dialog closed. */
  readonly results: readonly E[] | null;
  readonly nameOf: (id: string) => string;
  /** More to say about a row that succeeded (an album's emptied cells); null for nothing. */
  readonly detail?: (entry: E) => ReactNode;
  readonly onClose: () => void;
}

export function BatchOutcome<E extends BatchEntry>({ title, results, nameOf, detail, onClose }: BatchOutcomeProps<E>) {
  if (results === null) return null;
  const failed = results.filter(isFailure);
  const shown = results.filter((entry) => isFailure(entry) || (detail?.(entry) ?? null) !== null);
  return (
    <Modal open title={title} onCancel={onClose} footer={<Button onClick={onClose}>知道了</Button>} width={640}>
      <Typography.Paragraph>
        成功 {results.length - failed.length} 项{failed.length > 0 ? `，失败 ${failed.length} 项（仍保持选中）` : ""}
      </Typography.Paragraph>
      {shown.length === 0 ? null : (
        <Flex vertical gap="small" role="list" aria-label="逐项结果">
          {shown.map((entry) => (
            <Flex key={entry.id} vertical gap={2} role="listitem">
              <Typography.Text strong>{nameOf(entry.id)}</Typography.Text>
              {isFailure(entry) ? (
                <Typography.Text type="danger">
                  {entry.problem?.title ?? `失败（HTTP ${entry.status}）`}
                </Typography.Text>
              ) : (
                detail?.(entry)
              )}
              {(entry.problem?.holders?.length ?? 0) > 0 ? (
                <Typography.Text type="secondary">
                  {`持有者：${entry.problem?.holders?.map((h) => `${OBJECT_KIND[h.kind].title}「${h.name}」`).join("、")}`}
                </Typography.Text>
              ) : null}
            </Flex>
          ))}
        </Flex>
      )}
    </Modal>
  );
}
