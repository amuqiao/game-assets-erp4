// The items Job types (ADR-0014 §2) and the module's system schedule (ADR-0017 §3):
// - `items.export` (I10): a file-producing leaf on its own queue (one at a time: an export may hold 512 MB), admitted by
//   `items:export` (and by `POST /jobs`, whose submissions the hook checks the same way under `/params`);
// - `items.reclaim_blobs`: the platform-wide daily reclaim of files unreferenced for longer than `retention_days`
//   (ADR-0018 §4), INTERNAL (only the system schedule submits it, agent 裁决，M5), batch by batch in transactions of
//   their own until a batch comes back short.
import { DEFAULT_QUEUE, defineJob, defineQueue, type FilesLeafContext } from "@erp4/jobs";
import { type Database, type ModuleSchedule, type ObjectStorage, zipInPool } from "@erp4/platform";
import { z } from "zod";
import { checkExportIds, EXPORT_JOB_TYPE, readItemExport, runItemExport } from "../application/export-items.ts";
import { exportModels, selectModels } from "../application/model-export.ts";
import type { BlobLedger, ExportIo, ItemStore, ReadExportObject } from "../application/ports.ts";
import { reclaimBlobs } from "../application/reclaim-blobs.ts";
import { ItemExport as ExportParams } from "./schemas.ts";

export const EXPORT_QUEUE = defineQueue({ name: "items.export", workerConcurrency: 1 });

export const RECLAIM_JOB_TYPE = "items.reclaim_blobs";

/** Daily, platform-wide: files are content-addressed across games (ADR-0017 §3); 30 days (ADR-0018 §4). */
export const RECLAIM_SCHEDULE: ModuleSchedule = {
  key: "reclaim_blobs",
  name: "回收无引用的原件",
  scope: "PLATFORM",
  cron: "30 3 * * *",
  job: { type: RECLAIM_JOB_TYPE, params: { retention_days: 30 } },
};

const ReclaimParams = z.strictObject({ retention_days: z.int().min(1).meta({ title: "无引用保留天数" }) });

/** Ledger rows locked and reclaimed per transaction. */
const RECLAIM_BATCH = 500;

const DAY_MS = 24 * 60 * 60 * 1000;

function gameOf(gameId: string | null): string {
  if (gameId === null) throw new Error("An item export was admitted without a game");
  return gameId;
}

export interface ItemsJobDeps {
  readonly database: Pick<Database, "transaction">;
  readonly items: Pick<ItemStore, "records" | "rendersByIds">;
  readonly ledger: BlobLedger;
  readonly storage: Pick<ObjectStorage, "delete">;
  readonly readObject: ReadExportObject;
}

export function itemsJobTypes(deps: ItemsJobDeps) {
  const exportType = defineJob({
    type: EXPORT_JOB_TYPE,
    title: "导出原件",
    description: "打包所选原件、模型交接包或渲染图，经 Job 下载",
    visibility: "PUBLIC",
    kind: "PLAIN",
    execution: "LEAF",
    files: true,
    params: ExportParams,
    result: z.strictObject({ item_count: z.int().min(0) }),
    errors: ["ITEM_EXPORT_TOO_LARGE", "ITEM_CONTENT_MISSING", "EXPORT_OUTPUT_INVALID"],
    queue: EXPORT_QUEUE.name,
    admit: async (tx, request) => {
      await checkExportIds(tx, deps.items, gameOf(request.game_id), request.params.item_ids, "/params");
      if (request.params.model_export)
        await selectModels(
          tx,
          deps.items,
          gameOf(request.game_id),
          request.params.item_ids,
          request.params.model_export,
          "/params",
          true,
        );
      return {};
    },
    execute: async (ctx: FilesLeafContext<z.output<typeof ExportParams>>, params) => {
      const gameId = gameOf(ctx.game_id);
      const io: ExportIo = {
        writeFile: (name, mediaType, bytes) => ctx.writeFile(name, mediaType, bytes),
        zip: (entries) => zipInPool((task, input) => ctx.compute(task, input), entries),
        signal: ctx.signal,
      };
      const modelExport = params.model_export;
      if (modelExport !== undefined) {
        const groups = await deps.database.transaction((tx) =>
          selectModels(tx, deps.items, gameId, params.item_ids, modelExport, "", false),
        );
        return exportModels(deps.readObject, io, gameId, groups, modelExport);
      }
      const records = await deps.database.transaction((tx) => readItemExport(tx, deps.items, gameId, params.item_ids));
      return runItemExport(deps.readObject, io, records);
    },
  });
  const reclaim = defineJob({
    type: RECLAIM_JOB_TYPE,
    title: "回收无引用的原件",
    description: "删除无引用超过保留天数的原件与报告文件",
    visibility: "INTERNAL",
    kind: "PLAIN",
    execution: "LEAF",
    params: ReclaimParams,
    result: z.strictObject({ reclaimed: z.int().min(0) }),
    errors: [],
    queue: DEFAULT_QUEUE.name,
    execute: async (ctx, params) => {
      // From the time the Job was accepted: a re-run step judges the same cutoff.
      const unreferencedBefore = new Date(ctx.now().getTime() - params.retention_days * DAY_MS);
      let reclaimed = 0;
      for (;;) {
        const batch = await deps.database.transaction((tx) =>
          reclaimBlobs(tx, deps, { unreferencedBefore, limit: RECLAIM_BATCH }),
        );
        reclaimed += batch.length;
        if (batch.length < RECLAIM_BATCH) return { reclaimed };
      }
    },
  });
  return { types: [exportType, reclaim], queues: [EXPORT_QUEUE] };
}
