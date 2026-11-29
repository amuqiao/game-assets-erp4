// T1–T3 (ADR-0040 §2.8, ADR-0020): the unified trash over every registered kind — listing merged by deletion time,
// restoring and purging in batches (one transaction, kinds in `restoreAfter` order, each entry in a savepoint, 207).
import {
  AppError,
  arrayParam,
  BatchResult,
  batchResults,
  checkBatchLimit,
  clientHeaders,
  collectionMethodPath,
  type Database,
  defineRoute,
  type ErrorRegistry,
  type FrozenRegistry,
  type ModuleRoute,
  pageOf,
  pageParams,
  problemResponses,
  requireContext,
  sortParam,
  TRASH_BATCH_LIMIT,
  type TrashKinds,
} from "@erp4/platform";
import { z } from "zod";
import { listTrash, purgeEntries, restoreEntries } from "../application/trash.ts";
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

export interface TrashRoutesDeps {
  readonly registry: Pick<FrozenRegistry, "game">;
  readonly errors: ErrorRegistry;
  readonly database: Pick<Database, "transaction">;
  /** The registered kinds (the platform service, frozen after assembly). */
  readonly kinds: TrashKinds;
}

export function trashRoutes({ registry, errors, database, kinds }: TrashRoutesDeps): ModuleRoute[] {
  const requireGame = (gameId: string) => {
    if (registry.game(gameId) === undefined) throw new AppError("GAME_NOT_FOUND", { detail: gameId });
  };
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
      handler: async (request) => {
        const gameId = request.params.game_id;
        requireGame(gameId);
        const q = request.query;
        return database.transaction((tx) =>
          listTrash(tx, kinds, gameId, {
            ...(q.kind === undefined ? {} : { kinds: q.kind }),
            ...(q.q === undefined || q.q === "" ? {} : { q: q.q }),
            ...(q.deleted_at_from === undefined ? {} : { deleted_at_from: new Date(q.deleted_at_from) }),
            ...(q.deleted_at_to === undefined ? {} : { deleted_at_to: new Date(q.deleted_at_to) }),
            order: q.sort?.[0] ?? "-deleted_at",
            page: q.page,
            page_size: q.page_size,
          }),
        );
      },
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
      handler: async (request, reply) => {
        const gameId = request.params.game_id;
        requireGame(gameId);
        const entries = request.body.entries;
        checkBatchLimit(entries.length, TRASH_BATCH_LIMIT);
        const results = await database.transaction(async (tx) =>
          batchResults(
            entries.map((e) => e.id),
            await restoreEntries(tx, kinds, gameId, entries),
            { errors, requestId: requireContext().request_id, status: 200 },
          ),
        );
        return reply.code(207).send({ results });
      },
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
      handler: async (request, reply) => {
        const gameId = request.params.game_id;
        requireGame(gameId);
        const entries = request.body.entries;
        checkBatchLimit(entries.length, TRASH_BATCH_LIMIT);
        const results = await database.transaction(async (tx) =>
          batchResults(
            entries.map((e) => e.id),
            await purgeEntries(tx, kinds, gameId, entries),
            { errors, requestId: requireContext().request_id, status: 204 },
          ),
        );
        return reply.code(207).send({ results });
      },
    }),
  ];
}
