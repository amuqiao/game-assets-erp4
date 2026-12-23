// Job 的产出与输入件（ADR-0036 §2 Job 详情，ADR-0040 §2.2 平台结果外壳）：产件 Job 按结果 `items[]` 的排名列出件，标出
// 推荐件与是否达到目标档位（`matched`）；批量列出选交的件（`selected`）、已不可用的复用件（`unavailable`），一件都未达标时
// 显示「0 件达标」；其他种类显示第一件产出。输入件来自 `inputs`。每个列表的件信息由一次 `items:search { id[] }` 取得。
// 每件产出都有「试玩」（按件的 `actions.play`）。
import { Alert, Empty, Flex, Skeleton, Typography, theme } from "antd";
import { z } from "zod";
import { errorTitle } from "../../api/client.ts";
import type { JobType, Product } from "../../api/queries/games.ts";
import { type ItemRow, useItemsByIds } from "../../api/queries/items.ts";
import { type Job, useJobTree } from "../../api/queries/jobs.ts";
import { usePlaySession } from "../../api/queries/play.ts";
import type { OpenRef } from "../../components/detail-drawer.tsx";
import { ItemThumb } from "../../components/item/item-thumb.tsx";
import { PlayButton } from "../../components/play/play-host-button.tsx";
import { StatusTag } from "../../components/status-tag.tsx";
import { OUTPUT_MARKS } from "../../dicts/index.ts";
import { shortCode } from "../../lib/format.ts";
import { subtreeOf } from "./job-evidence.tsx";

/** The platform's result shells (ADR-0040 §2.2); a result that does not fit is an error, never guessed at. */
const productionResult = z.object({
  items: z.array(
    z.object({ item_id: z.string(), rank: z.int(), recommended: z.boolean(), matched: z.boolean().nullable() }),
  ),
});
const batchResult = z.object({ selected: z.array(z.string()), unavailable: z.array(z.string()) });

interface Row {
  readonly origin?: Job;
  readonly id: string;
  readonly rank?: number;
  readonly recommended?: boolean;
  readonly matched?: boolean | null;
}

/** 一件产出的「试玩」。 */
function OutputPlay({ gameId, item }: { readonly gameId: string; readonly item: ItemRow }) {
  const session = usePlaySession(gameId, item.product_id);
  return <PlayButton item={item} action={item.actions.play} session={session} size="small" />;
}

function ItemList({
  gameId,
  rows,
  products,
  open,
  from,
  play = false,
}: {
  /** 产出提供「试玩」，输入件不提供。 */
  readonly play?: boolean;
  readonly gameId: string;
  readonly rows: readonly Row[];
  readonly products: readonly Product[];
  readonly open: OpenRef;
  readonly from: string;
}) {
  const { token } = theme.useToken();
  const items = useItemsByIds(
    gameId,
    rows.map((row) => row.id),
  );
  if (items.isError) return <Alert type="error" showIcon title={errorTitle(items.error)} />;
  if (rows.length > 0 && items.isPending) return <Skeleton active paragraph={{ rows: 2 }} />;
  return (
    <Flex vertical>
      {rows.map((row) => {
        const item: ItemRow | undefined = items.data?.get(row.id);
        return (
          <Flex
            key={row.id}
            gap="small"
            align="center"
            style={{ padding: `${token.paddingXS}px 0`, borderBottom: `1px solid ${token.colorSplit}` }}
          >
            {row.origin && (
              <Typography.Link
                href="#"
                onClick={(e) => {
                  e.preventDefault();
                  if (row.origin) open(`job:${row.origin.id}`, from);
                }}
              >
                执行 #{shortCode(row.origin.id)} · 第 {row.origin.attempt} 次尝试
              </Typography.Link>
            )}
            {row.rank === undefined ? null : (
              <Typography.Text type="secondary" style={{ width: 28 }}>
                #{row.rank}
              </Typography.Text>
            )}
            <ItemThumb
              gameId={gameId}
              thumbnail={item?.thumbnail ?? null}
              product={products.find((p) => p.id === item?.product_id)}
              alt={item?.title ?? shortCode(row.id)}
              size={40}
            />
            {item ? (
              <Typography.Link
                href="#"
                onClick={(event) => {
                  event.preventDefault();
                  open(`item:${row.id}`, from);
                }}
              >
                {item.title}
              </Typography.Link>
            ) : (
              <Typography.Text type="secondary">件 {shortCode(row.id)} 已不在</Typography.Text>
            )}
            {row.recommended ? (
              <StatusTag tone={OUTPUT_MARKS.recommended.tone}>{OUTPUT_MARKS.recommended.title}</StatusTag>
            ) : null}
            {row.matched === true ? (
              <StatusTag tone={OUTPUT_MARKS.matched.tone}>{OUTPUT_MARKS.matched.title}</StatusTag>
            ) : row.matched === false ? (
              <StatusTag tone={OUTPUT_MARKS.unmatched.tone}>{OUTPUT_MARKS.unmatched.title}</StatusTag>
            ) : null}
            {play && item && item.deleted_at === null ? (
              <span style={{ marginLeft: "auto" }}>
                <OutputPlay gameId={gameId} item={item} />
              </span>
            ) : null}
          </Flex>
        );
      })}
    </Flex>
  );
}

function SavedDescendantOutputs({
  gameId,
  job,
  products,
  open,
  from,
}: {
  readonly gameId: string;
  readonly job: Job;
  readonly products: readonly Product[];
  readonly open: OpenRef;
  readonly from: string;
}) {
  const descendants = useJobTree(gameId, job.root_job_id);
  if (descendants.isError) return <Alert type="error" showIcon title={errorTitle(descendants.error)} />;
  if (descendants.isPending) return <Skeleton active paragraph={{ rows: 2 }} />;
  const branch = new Set(subtreeOf(job, descendants.data.items));
  const saved = descendants.data.items.filter(
    (child) => child.id !== job.id && branch.has(child.id) && child.outputs.first?.ref_kind === "ITEM",
  );
  const seen = new Set<string>();
  const rows = saved.flatMap((child) => {
    const parsed = productionResult.safeParse(child.result);
    const batch = batchResult.safeParse(child.result);
    const ids = parsed.success
      ? parsed.data.items.map((item) => item.item_id)
      : batch.success
        ? batch.data.selected
        : child.outputs.first
          ? [child.outputs.first.ref_id]
          : [];
    const unique = ids.filter((id) => {
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    return unique.map((id) => ({ id, origin: child }));
  });
  return (
    <Flex vertical gap="small">
      <Typography.Text type="secondary">本次执行失败，以下为子流程已保存的成果。</Typography.Text>
      {rows.length === 0 ? (
        <Typography.Text type="secondary">尚无可列出的已保存成果，可在过程里检查子任务。</Typography.Text>
      ) : (
        <ItemList gameId={gameId} rows={rows} products={products} open={open} from={from} />
      )}
    </Flex>
  );
}

export function JobOutputs({
  gameId,
  job,
  jobType,
  products,
  open,
  from,
}: {
  readonly gameId: string;
  readonly job: Job;
  readonly jobType: JobType | undefined;
  readonly products: readonly Product[];
  readonly open: OpenRef;
  readonly from: string;
}) {
  if (job.state === "FAILED" && job.child_count > 0)
    return <SavedDescendantOutputs gameId={gameId} job={job} products={products} open={open} from={from} />;
  if (job.state !== "SUCCEEDED" || job.result === null)
    return <Typography.Text type="secondary">{job.state === "FAILED" ? "没有产出" : "完成后显示产出"}</Typography.Text>;
  const list = (rows: readonly Row[]) => (
    <ItemList gameId={gameId} rows={rows} products={products} open={open} from={from} play />
  );
  if (jobType?.kind === "PRODUCTION") {
    const parsed = productionResult.safeParse(job.result);
    if (!parsed.success) return <Alert type="error" showIcon title="结果不符合产件的平台外壳" />;
    const rows = [...parsed.data.items].sort((a, b) => a.rank - b.rank);
    return list(rows.map((row) => ({ id: row.item_id, ...row })));
  }
  if (jobType?.kind === "BATCH") {
    const parsed = batchResult.safeParse(job.result);
    if (!parsed.success) return <Alert type="error" showIcon title="结果不符合批量的平台外壳" />;
    const { selected, unavailable } = parsed.data;
    return (
      <Flex vertical gap="small">
        {selected.length === 0 ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="0 件达标：没有选交的件" />
        ) : (
          <>
            <Typography.Text type="secondary">选交 {selected.length} 件</Typography.Text>
            {list(selected.map((id) => ({ id })))}
          </>
        )}
        {unavailable.length === 0 ? null : (
          <Alert
            type="warning"
            showIcon
            title={`${unavailable.length} 件已删除，不再可用`}
            description={unavailable.map(shortCode).join("、")}
          />
        )}
      </Flex>
    );
  }
  if (job.outputs.first === null) return <Typography.Text type="secondary">没有产出</Typography.Text>;
  return (
    <Flex vertical gap={4}>
      <Typography.Text type="secondary">共 {job.outputs.count} 件，第一件：</Typography.Text>
      {list([{ id: job.outputs.first.ref_id }])}
    </Flex>
  );
}

/** A role's title: the parameter's schema title (「主卡」), else the role key. */
const roleTitle = (jobType: JobType | undefined, role: string): string => {
  const properties = jobType?.params_schema.properties as Record<string, { title?: unknown }> | undefined;
  const title = properties?.[role]?.title;
  return typeof title === "string" ? title : role;
};

export function JobInputs({
  gameId,
  job,
  jobType,
  products,
  open,
  from,
}: {
  readonly gameId: string;
  readonly job: Job;
  readonly jobType: JobType | undefined;
  readonly products: readonly Product[];
  readonly open: OpenRef;
  readonly from: string;
}) {
  const refs = job.inputs.filter((input) => input.ref_kind === "ITEM");
  if (refs.length === 0) return <Typography.Text type="secondary">没有输入件</Typography.Text>;
  const roles = [...new Set(refs.map((input) => input.role))];
  return (
    <Flex vertical gap="small">
      {roles.map((role) => (
        <div key={role}>
          <Typography.Text strong>{roleTitle(jobType, role)}</Typography.Text>
          <ItemList
            gameId={gameId}
            rows={refs.filter((input) => input.role === role).map((input) => ({ id: input.ref_id }))}
            products={products}
            open={open}
            from={from}
          />
        </div>
      ))}
    </Flex>
  );
}
