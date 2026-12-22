// The albums object-action Job types (ADR-0026 §3, §5, ADR-0014 §2): allocation (`albums.allocate`, the result is
// the plan) and export (`albums.export`, one ZIP as the Job's temporary file). Both are leaves on their own queue,
// partitioned by album with one Job at a time per album; their parameters are the album id from the path plus the
// request body as is, and what admission resolves goes into the basis. Also the submission both endpoints share.
import {
  type Basis,
  type CallerPrecheck,
  defineJob,
  defineQueue,
  type FilesLeafContext,
  type JobEngine,
  type JobSchema,
  jobBody,
} from "@erp4/jobs";
import { type Database, requireContext, type Tx } from "@erp4/platform";
import { z } from "zod";
import { ALLOCATE_JOB_TYPE, type AllocationBasis, admitAllocation, runAllocation } from "../application/allocation.ts";
import type { ImageEncoder } from "../application/asset-pack.ts";
import type { AlbumsDeps } from "../application/deps.ts";
import {
  admitExport,
  EXPORT_JOB_TYPE,
  type ExportBasis,
  type PackEntry,
  readExport,
  runExport,
} from "../application/export.ts";
import { AllocationModeSchema, AllocationResult, ImageExport } from "../contract/schemas.ts";

export const ALLOCATE_QUEUE = defineQueue({ name: "albums.allocate", partitionConcurrency: 1 });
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
  readonly deps: AlbumsDeps;
  readonly database: Pick<Database, "transaction">;
  readonly encodeImage: ImageEncoder;
  /** Packs the export's entries with the leaf's `compute` (the thread pool, aborted with the leaf's signal). */
  readonly zip: (compute: FilesLeafContext<unknown>["compute"], entries: readonly PackEntry[]) => Promise<Uint8Array>;
}

export function albumsJobTypes({ deps, database, zip, encodeImage }: AlbumsJobDeps) {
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
    execute: async (ctx: FilesLeafContext<z.output<typeof ExportParams>>, params) => {
      const gameId = gameOf(ctx.game_id);
      const basis: ExportBasis = {
        album_revision: ctx.basis.album_revision as number,
        format: ctx.basis.format as string,
      };
      const snapshot = await database.transaction((tx) => readExport(tx, deps, gameId, params.album_id, basis));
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
  return { types: [allocate, exportType], queues: [ALLOCATE_QUEUE, EXPORT_QUEUE] };
}

export type JobBody = z.output<typeof JobSchema>;

/** What an object-action endpoint submits: the album, the action, the type's parameters and the caller's checks. */
export interface ObjectActionSubmission {
  readonly gameId: string;
  readonly albumId: string;
  readonly action: "allocate" | "export";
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
