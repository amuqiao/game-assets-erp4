// Pieces the production records, the Job detail and the Job page share: a Job type's Chinese name and key, the state tag (with
// a batch's progress while it runs), the source, and the output cell — the first output's thumbnail and name, read for
// a whole page with one `items:search { id[] }` (ADR-0040 §2.2: `outputs.first` is a neutral reference).
import { FileZipOutlined } from "@ant-design/icons";
import { Flex, Typography } from "antd";
import { z } from "zod";
import type { JobType, Product } from "../../api/queries/games.ts";
import { type ItemRow, useItemsByIds } from "../../api/queries/items.ts";
import { type Job, jobFilesOf, NO_FILES_SHELL } from "../../api/queries/jobs.ts";
import { ItemThumb } from "../../components/item/item-thumb.tsx";
import { DictTag } from "../../components/status-tag.tsx";
import { JOB_STATE, OBJECT_KIND, REQUEST_SOURCE } from "../../dicts/index.ts";
import { shortCode } from "../../lib/format.ts";

/** A Job type's name; a type that is gone keeps its key. */
export const jobTypeTitle = (jobTypes: readonly JobType[] | undefined, type: string): string =>
  jobTypes?.find((jobType) => jobType.type === type)?.title ?? type;

/** Job 类型键（代码名，如 `pixel_bus.art_pixel_openai`）：跟在中文名后，等宽小字、可复制，沟通与查代码时用。 */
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
  if (job.target?.kind === "ALBUM" && job.target.action === "export" && job.state === "SUCCEEDED") {
    const files = jobFilesOf(job);
    const metadata = z.object({ format: z.string(), album_revision: z.int().min(0) }).safeParse(job.result);
    if (files === null || !metadata.success) return <Typography.Text type="danger">{NO_FILES_SHELL}</Typography.Text>;
    return (
      <Flex gap="small" align="center" style={{ minWidth: 0 }}>
        <FileZipOutlined style={{ fontSize: 20 }} />
        <Flex vertical style={{ minWidth: 0 }}>
          <Typography.Text ellipsis={{ tooltip: true }} style={{ maxWidth: "100%" }}>
            {files.length === 0 ? "没有导出文件" : files[0]?.name}
          </Typography.Text>
          <Typography.Text type="secondary">
            第 {metadata.data.album_revision} 版 · {metadata.data.format}
            {files.length > 1 ? ` · 共 ${files.length} 个文件` : ""}
          </Typography.Text>
        </Flex>
      </Flex>
    );
  }
  if (first === null)
    return (
      <Typography.Text type="secondary">
        {job.state === "QUEUED"
          ? "等待执行"
          : job.state === "RUNNING"
            ? "执行中"
            : job.state === "FAILED"
              ? job.child_count > 0
                ? "检查已保存的子流程成果"
                : "未产出素材"
              : job.target?.kind === "ALBUM"
                ? `册 ${shortCode(job.target.id)}`
                : "无产件结果"}
      </Typography.Text>
    );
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
  if (job.target?.kind === "ALBUM" && job.target.action === "export")
    return (
      <Flex vertical align="center" justify="center" gap="small" style={{ padding: 20, minHeight: 120 }}>
        <OutputCell gameId={gameId} job={job} items={items} products={products} />
      </Flex>
    );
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
