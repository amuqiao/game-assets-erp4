// 三类册对象动作各有独立队列，按册分区。发布任务固化实物，导出任务交付临时文件。
import {
  type Basis,
  type CallerPrecheck,
  DEFAULT_QUEUE,
  defineJob,
  defineQueue,
  type FileReadRequest,
  type FilesLeafContext,
  type JobEngine,
  type JobSchema,
  jobBody,
} from "@erp4/jobs";
import { type Database, type ModuleSchedule, requireContext, type Tx } from "@erp4/platform";
import { z } from "zod";
import { ALLOCATE_JOB_TYPE, type AllocationBasis, admitAllocation, runAllocation } from "../application/allocation.ts";
import type { ImageEncoder } from "../application/asset-pack.ts";
import type { AlbumsDeps } from "../application/deps.ts";
import {
  admitExport,
  authorizeExport,
  EXPORT_JOB_TYPE,
  type ExportBasis,
  type PackEntry,
  readExport,
  runExport,
} from "../application/export.ts";
import { reclaimArchives } from "../application/reclaim-archives.ts";
import {
  type ArchiveStorage,
  admitPublish,
  archiveBytes,
  commitRelease,
  PUBLISH_JOB_TYPE,
  prepareRelease,
  readCandidate,
} from "../application/release.ts";
import { AllocationModeSchema, AllocationResult, ImageExport } from "../contract/schemas.ts";
import { fileBase } from "../domain/export.ts";

export const RECLAIM_ARCHIVES_JOB_TYPE = "albums.reclaim_archives";

/** 每天一次，平台级：归档按摘要寻址，台账不分游戏（ADR-0026「正式发布与撤回」）。 */
export const RECLAIM_ARCHIVES_SCHEDULE: ModuleSchedule = {
  key: "reclaim_archives",
  name: "回收无引用的正式归档",
  scope: "PLATFORM",
  cron: "40 3 * * *",
  job: { type: RECLAIM_ARCHIVES_JOB_TYPE, params: { retention_days: 1 } },
};

const ReclaimParams = z.strictObject({ retention_days: z.int().min(1).meta({ title: "无引用保留天数" }) });

/** 每个事务锁住并回收的台账行数。 */
const RECLAIM_BATCH = 500;
const DAY_MS = 24 * 60 * 60 * 1000;

export const ALLOCATE_QUEUE = defineQueue({ name: "albums.allocate", partitionConcurrency: 1 });
export const PUBLISH_QUEUE = defineQueue({ name: PUBLISH_JOB_TYPE, partitionConcurrency: 1 });
export const EXPORT_QUEUE = defineQueue({ name: "albums.export", partitionConcurrency: 1 });

const AllocationParams = z.strictObject({
  album_id: z.string().meta({ title: "册" }),
  allocator: z.string().optional().meta({ title: "分配算子" }),
  mode: AllocationModeSchema.meta({ title: "范围" }),
  fill_unmatched: z.boolean().optional().meta({ title: "没有同名件时按条件补齐" }),
});

const ExportParams = z.strictObject({
  album_id: z.string().meta({ title: "册" }),
  format: z.string().optional().meta({ title: "导出格式" }),
  image_export: ImageExport.optional().meta({ title: "图片编码" }),
});

/** The export type's own result; the engine adds the shell's `files[]` next to it. */
const ExportResult = z.strictObject({ album_revision: z.int().min(0), format: z.string() });

/** Codes the export may fail with (ITEM_CONTENT_MISSING is items', EXPORT_OUTPUT_INVALID the engine's). */
const EXPORT_CODES = [
  "ALBUM_CHANGED",
  "ALBUM_DELETED",
  "ALBUM_EXPORT_TOO_LARGE",
  "ALBUM_EXPORT_REJECTED",
  "ITEM_CONTENT_MISSING",
  "ITEM_NOT_APPROVED",
  "EXPORT_OUTPUT_INVALID",
  "EXPORTER_NOT_FOUND",
];

const ALLOCATION_CODES = [
  "ALLOCATION_RESULT_INVALID",
  "ALLOCATION_TOO_LARGE",
  "ALBUM_PUBLISHED",
  "ALBUM_DELETED",
  "ALLOCATOR_NOT_FOUND",
];

function gameOf(gameId: string | null): string {
  if (gameId === null) throw new Error("An albums Job was admitted without a game");
  return gameId;
}

const allocationBasis = (basis: Basis): AllocationBasis => ({
  allocator: basis.allocator as string,
  album_revision: basis.album_revision as number,
});

export interface AlbumsJobDeps {
  readonly storage: ArchiveStorage;
  readonly deps: AlbumsDeps;
  readonly database: Pick<Database, "transaction">;
  readonly encodeImage: ImageEncoder;
  /** Packs the export's entries with the leaf's `compute` (the thread pool, aborted with the leaf's signal). */
  readonly zip: (compute: FilesLeafContext<unknown>["compute"], entries: readonly PackEntry[]) => Promise<Uint8Array>;
}

export function albumsJobTypes({ deps, database, zip, encodeImage, storage }: AlbumsJobDeps) {
  const allocate = defineJob({
    type: ALLOCATE_JOB_TYPE,
    title: "自动分配",
    description: "按一个分配算子为册的目标格算出方案（不写册，应用前可预览）",
    visibility: "PUBLIC",
    kind: "OBJECT_ACTION",
    execution: "LEAF",
    params: AllocationParams,
    result: AllocationResult,
    errors: ALLOCATION_CODES,
    queue: ALLOCATE_QUEUE.name,
    partitionKey: (params) => params.album_id,
    admit: async (tx, request) => ({
      basis: { ...(await admitAllocation(tx, deps, gameOf(request.game_id), request.params)) },
    }),
    execute: (ctx, params) =>
      runAllocation({ ...deps, database }, gameOf(ctx.game_id), params, allocationBasis(ctx.basis)),
  });
  const publishType = defineJob({
    type: PUBLISH_JOB_TYPE,
    title: "发布交付册",
    description: "按审核快照生成并固定全部正式交付包，提交前重新核对依赖",
    visibility: "PUBLIC",
    kind: "OBJECT_ACTION",
    execution: "LEAF",
    params: z.strictObject({
      album_id: z.string().meta({ title: "册" }),
      review_digest: z.string().meta({ title: "审核摘要" }),
    }),
    result: z.strictObject({
      album_revision: z.int().positive(),
      archives: z.array(z.strictObject({ format: z.string(), size: z.int().positive(), sha256: z.string() })),
    }),
    errors: [
      ...EXPORT_CODES,
      "ALBUM_PUBLISHED",
      "ALBUM_NOT_FULL",
      "ALBUM_SLOTS_STALE",
      "ALBUM_SPEC_UNMET",
      "ALBUM_ITEMS_NOT_APPROVED",
      "ALBUM_DELIVERY_UNMET",
      "PRODUCT_NOT_FOUND",
      "PRODUCT_FROZEN",
    ],
    queue: PUBLISH_QUEUE.name,
    partitionKey: (p) => p.album_id,
    admit: async (tx, request) => ({ basis: await admitPublish(tx, deps, gameOf(request.game_id), request.params) }),
    execute: async (ctx, p) => {
      const candidate = await database.transaction((tx) => readCandidate(tx, deps, gameOf(ctx.game_id), p, ctx.basis));
      return prepareRelease(
        deps,
        storage,
        { signal: ctx.signal, encodeImage, zip: (entries) => zip((task, input) => ctx.compute(task, input), entries) },
        candidate,
        (sha256, sizeBytes) => database.transaction((tx) => deps.archives.register(tx, sha256, sizeBytes)),
      );
    },
    commit: async (tx, s) => ({
      result: await commitRelease(tx, deps, gameOf(s.game_id), s.params, s.basis, s.result),
    }),
  });
  const exportType = defineJob({
    type: EXPORT_JOB_TYPE,
    title: "导出",
    description: "把已发布的册按导出格式打包成 ZIP，经 Job 下载",
    visibility: "PUBLIC",
    kind: "OBJECT_ACTION",
    execution: "LEAF",
    files: true,
    params: ExportParams,
    result: ExportResult,
    errors: EXPORT_CODES,
    queue: EXPORT_QUEUE.name,
    partitionKey: (params) => params.album_id,
    admit: async (tx, request) => ({
      basis: { ...(await admitExport(tx, deps, gameOf(request.game_id), request.params)) },
    }),
    authorizeFile: async (tx: Tx, r: FileReadRequest<z.output<typeof ExportParams>>) => {
      await authorizeExport(tx, deps, gameOf(r.game_id), r.params.album_id, {
        album_revision: r.basis.album_revision as number,
        format: r.basis.format as string,
      });
    },
    execute: async (ctx: FilesLeafContext<z.output<typeof ExportParams>>, params) => {
      const gameId = gameOf(ctx.game_id);
      const basis: ExportBasis = {
        album_revision: ctx.basis.album_revision as number,
        format: ctx.basis.format as string,
      };
      const snapshot = await database.transaction((tx) => readExport(tx, deps, gameId, params.album_id, basis));

      if ("archive" in snapshot) {
        const bytes = await archiveBytes(storage, snapshot.archive);
        ctx.signal.throwIfAborted();
        const file = await ctx.writeFile(
          `${fileBase(snapshot.album.name)}.${basis.format}.zip`,
          "application/zip",
          bytes,
        );
        return { value: { ...basis }, files: [file] };
      }
      return runExport(
        deps,
        {
          encodeImage,
          writeFile: (name, mediaType, bytes) => ctx.writeFile(name, mediaType, bytes),
          zip: (entries) => zip((task, input) => ctx.compute(task, input), entries),
          signal: ctx.signal,
        },
        snapshot,
        params.image_export,
      );
    },
  });
  const reclaim = defineJob({
    type: RECLAIM_ARCHIVES_JOB_TYPE,
    title: "回收无引用的正式归档",
    description: "删除无引用超过保留天数的正式交付归档",
    visibility: "INTERNAL",
    kind: "PLAIN",
    execution: "LEAF",
    params: ReclaimParams,
    result: z.strictObject({ reclaimed: z.int().min(0) }),
    errors: [],
    queue: DEFAULT_QUEUE.name,
    execute: async (ctx, params) => {
      // 从任务受理时刻起算：重跑的步骤判断同一个截止时刻。
      const unreferencedBefore = new Date(ctx.now().getTime() - params.retention_days * DAY_MS);
      let reclaimed = 0;
      for (;;) {
        const batch = await database.transaction((tx) =>
          reclaimArchives(tx, { archives: deps.archives, storage }, { unreferencedBefore, limit: RECLAIM_BATCH }),
        );
        reclaimed += batch.length;
        if (batch.length < RECLAIM_BATCH) return { reclaimed };
      }
    },
  });
  return { types: [allocate, exportType, publishType, reclaim], queues: [ALLOCATE_QUEUE, EXPORT_QUEUE, PUBLISH_QUEUE] };
}

export type JobBody = z.output<typeof JobSchema>;

/** What an object-action endpoint submits: the album, the action, the type's parameters and the caller's checks. */
export interface ObjectActionSubmission {
  readonly gameId: string;
  readonly albumId: string;
  readonly action: "allocate" | "export" | "publish";
  readonly type: string;
  readonly params: Readonly<Record<string, unknown>>;
  readonly idempotencyKey: string | undefined;
  readonly validateOnly: boolean;
  readonly precheck: CallerPrecheck;
}

export type SubmissionOutcome =
  | { readonly kind: "CHECKED" }
  | { readonly kind: "ADMITTED"; readonly job: JobBody; readonly replayed: boolean };

/**
 * Submits an object action through the engine in the caller's transaction (ADR-0014 §2–§3): the replay first, then
 * the precheck, then the type's hook; `validate_only` runs the same in a rolled-back savepoint.
 */
export async function submitObjectAction(
  tx: Tx,
  jobs: Pick<JobEngine, "admit" | "validate" | "readJob">,
  submission: ObjectActionSubmission,
): Promise<SubmissionOutcome> {
  const context = requireContext();
  if (context.source === undefined) throw new Error("A write request runs without a source");
  const request = {
    game_id: submission.gameId,
    type: submission.type,
    params: submission.params,
    source: context.source,
    request_id: context.request_id,
    target: { kind: "ALBUM" as const, id: submission.albumId, action: submission.action },
    via_object_action: true as const,
    precheck: submission.precheck,
    ...(submission.idempotencyKey === undefined ? {} : { idempotency_key: submission.idempotencyKey }),
  };
  if (submission.validateOnly) {
    await jobs.validate(tx, request);
    return { kind: "CHECKED" };
  }
  const admitted = await jobs.admit(tx, request);
  const view = await jobs.readJob(tx, admitted.job.id);
  if (view === undefined) throw new Error(`Job ${admitted.job.id} vanished after admission`);
  return { kind: "ADMITTED", job: jobBody(view), replayed: admitted.replayed };
}
