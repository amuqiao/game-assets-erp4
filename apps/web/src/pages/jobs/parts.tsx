// Pieces the production records, the Job detail and the Job page share: a Job type's Chinese name and key, the state tag (with
// a batch's progress while it runs), the source, and the output cell — the first output's thumbnail and name, read for
// a whole page with one `items:search { id[] }` (ADR-0040 §2.2: `outputs.first` is a neutral reference).
import { Flex, Typography } from "antd";
import type { JobType, Product } from "../../api/queries/games.ts";
import { type ItemRow, useItemsByIds } from "../../api/queries/items.ts";
import type { Job } from "../../api/queries/jobs.ts";
import { ItemThumb } from "../../components/item/item-thumb.tsx";
import { DictTag } from "../../components/status-tag.tsx";
import { JOB_STATE, OBJECT_KIND, REQUEST_SOURCE } from "../../dicts/index.ts";
import { shortCode } from "../../lib/format.ts";

/** A Job type's name; a type that is gone keeps its key. */
export const jobTypeTitle = (jobTypes: readonly JobType[] | undefined, type: string): string =>
  jobTypes?.find((jobType) => jobType.type === type)?.title ?? type;

/** Job 类型键（代码名，如 `bead_bus2.art_pixel_openai`）：跟在中文名后，等宽小字、可复制，沟通与查代码时用。 */
export function JobTypeKey({ type }: { readonly type: string }) {
  return (
    <Typography.Text
      type="secondary"
      code
      copyable={{ text: type, tooltips: ["复制类型键", "已复制"] }}
      style={{ fontSize: 12 }}
      onClick={(event) => event.stopPropagation()}
    >
      {type}
    </Typography.Text>
  );
}

export function JobStateTag({ job }: { readonly job: Pick<Job, "state" | "progress"> }) {
  const progress = job.progress;
  return (
    <Flex gap={4} align="center">
      <DictTag dict={JOB_STATE} value={job.state} />
      {progress !== null && (job.state === "RUNNING" || job.state === "QUEUED") ? (
        <Typography.Text type="secondary">
          {progress.done + progress.failed}/{progress.total}
        </Typography.Text>
      ) : null}
    </Flex>
  );
}

/** Where the Job came from; a schedule's id as its short code (its name arrives with the schedules page, M5). */
export function JobSource({ job }: { readonly job: Pick<Job, "source" | "source_ref"> }) {
  return (
    <Flex gap={4} align="center">
      <DictTag dict={REQUEST_SOURCE} value={job.source} />
      {job.source_ref === null ? null : (
        <Typography.Text type="secondary">
          {OBJECT_KIND[job.source_ref.kind].title} {shortCode(job.source_ref.id)}
        </Typography.Text>
      )}
    </Flex>
  );
}

/** The item ids of the Jobs' first outputs: one batch read per page. */
export const firstOutputIds = (jobs: readonly Job[]): string[] =>
  jobs.flatMap((job) => (job.outputs.first?.ref_kind === "ITEM" ? [job.outputs.first.ref_id] : []));

/** The first outputs of a page of Jobs, read with one `items:search { id[] }`. */
export const useFirstOutputs = (gameId: string, jobs: readonly Job[]) => useItemsByIds(gameId, firstOutputIds(jobs));

export function OutputCell({
  gameId,
  job,
  items,
  products,
}: {
  readonly gameId: string;
  readonly job: Job;
  readonly items: ReadonlyMap<string, ItemRow> | undefined;
  readonly products: readonly Product[];
}) {
  const first = job.outputs.first;
  if (first === null) return <Typography.Text type="secondary">—</Typography.Text>;
  const item = items?.get(first.ref_id);
  const more =
    job.outputs.count > 1 ? <Typography.Text type="secondary">等 {job.outputs.count} 件</Typography.Text> : null;
  if (item === undefined)
    return (
      <Flex gap={4} align="center">
        <Typography.Text code>{shortCode(first.ref_id)}</Typography.Text>
        {more}
      </Flex>
    );
  return (
    <Flex gap="small" align="center">
      <ItemThumb
        gameId={gameId}
        thumbnail={item.thumbnail}
        product={products.find((p) => p.id === item.product_id)}
        alt={item.title}
        size={32}
      />
      <Flex vertical>
        <Typography.Text>{item.title}</Typography.Text>
        {more}
      </Flex>
    </Flex>
  );
}

/** A Job's output as a card cover: its first output's picture, or the product's default picture. */
export function OutputCover({
  gameId,
  job,
  items,
  products,
  product,
}: {
  readonly gameId: string;
  readonly job: Job;
  readonly items: ReadonlyMap<string, ItemRow> | undefined;
  readonly products: readonly Product[];
  readonly product: Product | undefined;
}) {
  const item = job.outputs.first === null ? undefined : items?.get(job.outputs.first.ref_id);
  return (
    <ItemThumb
      gameId={gameId}
      thumbnail={item?.thumbnail ?? null}
      product={item ? products.find((p) => p.id === item.product_id) : product}
      alt={item?.title ?? "无产出"}
      size="cover"
    />
  );
}

/** 「第 3 条」 for a batch entry's call key; other call keys as they are. */
export const callKeyTitle = (callKey: string | null): string | null => {
  if (callKey === null) return null;
  const entry = /^entry:(\d+)$/.exec(callKey);
  return entry ? `第 ${Number(entry[1]) + 1} 条` : callKey;
};
