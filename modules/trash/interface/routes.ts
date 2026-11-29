// T1–T3 (ADR-0040 §2.8, ADR-0020): the unified trash over every registered kind — listing merged by deletion time,
// restoring and purging in batches (one transaction, kinds in `restoreAfter` order, each entry in a savepoint). The
// behaviour arrives with M5 2B: the routes are the contract (roadmap M5 step 1).
import {
  arrayParam,
  BatchResult,
  clientHeaders,
  collectionMethodPath,
  defineRoute,
  type ModuleRoute,
  pageOf,
  pageParams,
  problemResponses,
  sortParam,
} from "@erp4/platform";
import { z } from "zod";
import { RestoreBatchResult, TrashBatch, TrashEntry, TrashKindSchema } from "../contract/schemas.ts";

const TAG = "trash";
const TRASH = "/api/games/:game_id/trash-entries";
const gameParams = z.strictObject({ game_id: z.string() });
const dateTime = z.iso.datetime();

const TrashListQuery = z.strictObject({
  kind: arrayParam(TrashKindSchema).optional(),
  q: z.string().optional(),
  deleted_at_from: dateTime.optional(),
  deleted_at_to: dateTime.optional(),
  sort: sortParam(["deleted_at"]).optional(),
  ...pageParams,
});

function notImplemented(block: string): never {
  throw new Error(`Not implemented: M5 ${block}`);
}

export function trashRoutes(): ModuleRoute[] {
  return [
    defineRoute({
      method: "GET",
      url: TRASH,
      schema: {
        operationId: "listTrashEntries",
        tags: [TAG],
        summary: "回收站：各种类的已删除对象按删除时间归并",
        params: gameParams,
        querystring: TrashListQuery,
        response: { 200: pageOf(TrashEntry).meta({ id: "TrashEntryPage" }), ...problemResponses(404) },
      },
      handler: async () => notImplemented("2B"),
    }),
    defineRoute({
      method: "POST",
      url: collectionMethodPath(TRASH, "batch-restore"),
      schema: {
        operationId: "batchRestoreTrashEntries",
        tags: [TAG],
        summary: "批量恢复（先来源后产物、先件后册；已发布册恢复为草稿；逐项结果）",
        params: gameParams,
        headers: clientHeaders,
        body: TrashBatch,
        response: {
          207: { description: "逐项结果", content: { "application/json": { schema: RestoreBatchResult } } },
          ...problemResponses(404),
        },
      },
      handler: async () => notImplemented("2B"),
    }),
    defineRoute({
      method: "POST",
      url: collectionMethodPath(TRASH, "batch-purge"),
      schema: {
        operationId: "batchPurgeTrashEntries",
        tags: [TAG],
        summary: "批量永久清除（顺序与恢复相反；逐项结果）",
        params: gameParams,
        headers: clientHeaders,
        body: TrashBatch,
        response: {
          207: { description: "逐项结果", content: { "application/json": { schema: BatchResult } } },
          ...problemResponses(404),
        },
      },
      handler: async () => notImplemented("2B"),
    }),
  ];
}
