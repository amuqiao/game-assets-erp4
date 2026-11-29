// The plan preview (ADR-0026 §3, ADR-0036 册编辑), a composition of three reads: the allocation Job (J2, polled every 2
// seconds until it finishes; its result is the plan), the cells already on the page, and the planned items by id
// (`items:search { id[] }`, in batches). Each entry lays a ghost over its cell — the planned item marked 替换 / 新填, or
// 留空 with the API's reason (an entry with both items null only shows its reason). The panel sums the plan up and
// applies it whole (A16: a `validate_only` check, then the write); a stale plan says 「册已变化，请重新分配」 and lists
// each conflicting cell. Discarding only clears the preview.
import { Alert, App, Button, Descriptions, Flex, Spin, Typography, theme } from "antd";
import { type ReactNode, useMemo, useState } from "react";
import { ApiError, errorTitle } from "../../api/client.ts";
import {
  type AllocationResult,
  allocationResult,
  assignmentCounts,
  type CellConflict,
  isStale,
  useAllocators,
  useApplyPlan,
} from "../../api/queries/albums.ts";
import type { Product } from "../../api/queries/games.ts";
import { type ItemRow, useItemsByIdsBatched } from "../../api/queries/items.ts";
import { isUnfinished, type Job, useJob } from "../../api/queries/jobs.ts";
import { ItemThumb } from "../../components/item/item-thumb.tsx";
import { ALLOCATION_MODE, CELL_CONFLICT_REASON } from "../../dicts/index.ts";
import { shortCode } from "../../lib/format.ts";
import { STALE_MESSAGE } from "./feedback.ts";
import { entriesByCell, GHOST_TITLE, type GhostKind, ghostKind, ghostLabel, plannedItemIds } from "./plan.ts";
import type { CellGhost } from "./slot-rows.tsx";

export interface PlanPreview {
  readonly job: Job | undefined;
  readonly error: unknown;
  /** The plan, once the Job has succeeded. */
  readonly result: AllocationResult | undefined;
  readonly ghostOf: ((cell: { readonly id: string; readonly product_id: string }) => CellGhost | undefined) | undefined;
}

/** Reads the plan of the allocation Job `jobId` and makes the ghosts the rows lay over their cells. */
export function usePlanPreview(
  gameId: string,
  jobId: string | undefined,
  products: ReadonlyMap<string, Product>,
): PlanPreview {
  const job = useJob(gameId, jobId);
  const parsed = useMemo(
    () => (job.data?.state === "SUCCEEDED" ? allocationResult.safeParse(job.data.result) : undefined),
    [job.data],
  );
  const result = parsed?.success ? parsed.data : undefined;
  const items = useItemsByIdsBatched(gameId, result ? plannedItemIds(result) : []);
  const entries = useMemo(() => (result ? entriesByCell(result) : undefined), [result]);
  const ghostOf =
    entries === undefined
      ? undefined
      : (cell: { readonly id: string; readonly product_id: string }) => {
          const entry = entries.get(cell.id);
          if (entry === undefined) return undefined;
          const item = entry.item_id === null ? undefined : items.data?.get(entry.item_id);
          const kind = ghostKind(entry);
          const label = ghostLabel(entry, item?.title);
          return {
            label,
            node: (
              <Ghost
                gameId={gameId}
                kind={kind}
                label={label}
                reason={entry.empty_reason?.message}
                item={item}
                product={products.get(cell.product_id)}
              />
            ),
          };
        };
  const error = job.error ?? items.error ?? (parsed && !parsed.success ? new Error("分配结果不符合方案的格式") : null);
  return { job: job.data, error, result, ghostOf };
}

function Ghost({
  gameId,
  kind,
  label,
  reason,
  item,
  product,
}: {
  readonly gameId: string;
  readonly kind: GhostKind;
  readonly label: string;
  readonly reason: string | undefined;
  readonly item: ItemRow | undefined;
  readonly product: Product | undefined;
}) {
  const { token } = theme.useToken();
  const color = kind === "empty" ? token.colorTextTertiary : token.colorPrimary;
  return (
    <span
      aria-hidden
      data-ghost={kind}
      title={label}
      style={{
        position: "absolute",
        inset: 0,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 2,
        padding: 4,
        background: token.colorBgElevated,
        border: `1px dashed ${color}`,
        borderRadius: token.borderRadius,
        opacity: 0.94,
      }}
    >
      <span style={{ fontSize: token.fontSizeSM, color, lineHeight: 1 }}>{GHOST_TITLE[kind]}</span>
      {kind === "empty" ? (
        <Typography.Text type="secondary" ellipsis style={{ width: "100%", fontSize: 11, textAlign: "center" }}>
          {reason ?? "无件可填"}
        </Typography.Text>
      ) : (
        <>
          <span style={{ opacity: 0.75 }}>
            <ItemThumb gameId={gameId} thumbnail={item?.thumbnail ?? null} product={product} alt="" size={36} />
          </span>
          <Typography.Text ellipsis style={{ width: "100%", fontSize: 11, textAlign: "center" }}>
            {item?.title ?? "…"}
          </Typography.Text>
        </>
      )}
    </span>
  );
}

export interface PlanPanelProps {
  readonly gameId: string;
  readonly albumId: string;
  readonly plan: PlanPreview;
  /** 「#3 名称 · 第 2 格」 of any cell of the album, for the conflicts. */
  readonly locate: (cellId: string) => string;
  /** The selected cell and what the plan does there, spelled out in full (a tile only has room for a glimpse). */
  readonly selection: { readonly cellId: string; readonly label: string } | undefined;
  readonly onClose: () => void;
}

export function PlanPanel({ gameId, albumId, plan, locate, selection, onClose }: PlanPanelProps) {
  const { token } = theme.useToken();
  const { message } = App.useApp();
  const allocators = useAllocators(gameId);
  const apply = useApplyPlan(gameId, albumId);
  const [stale, setStale] = useState<readonly CellConflict[] | null>(null);
  const { job, result } = plan;

  const doApply = (jobId: string) => {
    setStale(null);
    apply.mutate(jobId, {
      onSuccess: () => {
        void message.success("已应用方案");
        onClose();
      },
      onError: (error) => {
        if (error instanceof ApiError && error.status === 409 && error.conflicts.length > 0) setStale(error.conflicts);
        else if (isStale(error)) void message.warning(STALE_MESSAGE);
        else void message.error(errorTitle(error));
      },
    });
  };

  let body: ReactNode;
  if (plan.error) body = <Alert type="error" showIcon title={errorTitle(plan.error)} />;
  else if (job === undefined || isUnfinished(job))
    body = (
      <Flex gap="small" align="center">
        <Spin size="small" />
        <Typography.Text>正在分配…</Typography.Text>
      </Flex>
    );
  else if (result === undefined)
    body = <Alert type="error" showIcon title={job.failure?.title ?? "分配没有完成"} description={job.failure?.hint} />;
  else {
    const counts = assignmentCounts(result);
    const allocator = allocators.data?.items.find((entry) => entry.id === result.allocator);
    body = (
      <Flex vertical gap="small">
        <Descriptions
          size="small"
          column={1}
          items={[
            { key: "mode", label: "模式", children: ALLOCATION_MODE[result.mode].title },
            { key: "allocator", label: "算子", children: allocator?.title ?? result.allocator },
            {
              key: "counts",
              label: "条目",
              children: (["replace", "fill", "empty"] as const)
                .map((kind) => `${GHOST_TITLE[kind]} ${counts[kind]}`)
                .join(" · "),
            },
            ...(selection === undefined
              ? []
              : [{ key: "selected", label: "选中格", children: `${locate(selection.cellId)}：${selection.label}` }]),
          ]}
        />
        {stale === null ? null : (
          <Alert
            type="warning"
            showIcon
            title="册已变化，请重新分配"
            description={
              <ul aria-label="冲突的格" style={{ margin: 0, paddingInlineStart: token.paddingMD }}>
                {stale.map((conflict) => (
                  <li key={`${conflict.cell_id}:${conflict.reason_code}`}>
                    {locate(conflict.cell_id)}：{CELL_CONFLICT_REASON[conflict.reason_code].title}
                  </li>
                ))}
              </ul>
            }
          />
        )}
        <Flex gap="small">
          <Button type="primary" loading={apply.isPending} onClick={() => doApply(job.id)}>
            应用方案
          </Button>
          <Button onClick={onClose}>放弃</Button>
        </Flex>
      </Flex>
    );
  }

  return (
    <Flex
      vertical
      gap="small"
      role="region"
      aria-label="分配方案"
      style={{ padding: token.paddingSM, border: `1px solid ${token.colorBorderSecondary}`, borderRadius: 8 }}
    >
      <Flex justify="space-between" align="center">
        <Typography.Text strong>分配方案</Typography.Text>
        {job ? <Typography.Text type="secondary">Job {shortCode(job.id)}</Typography.Text> : null}
      </Flex>
      {body}
      {result === undefined && job !== undefined && !isUnfinished(job) ? (
        <div>
          <Button size="small" onClick={onClose}>
            关闭
          </Button>
        </div>
      ) : null}
    </Flex>
  );
}
