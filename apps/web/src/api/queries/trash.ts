// The recycle bin (ADR-0020 §2–§3, ADR-0040 T1–T3): one page of deleted items and albums merged by deletion time (T1),
// batch restore (T2, each restored album listing the cells it emptied) and batch purge (T3), both answering one result
// per entry (207). An entry is addressed with the deletion generation it was listed with, so a stale row fails alone.
// A change rereads the bin and everything a restore or purge brings back or takes away (items, albums, counts).
import type { components, operations } from "@erp4/api-types";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, unwrap } from "../client.ts";

type Schemas = components["schemas"];
export type TrashEntry = Schemas["TrashEntry"];
export type TrashKind = Schemas["TrashKind"];
export type TrashListQuery = NonNullable<operations["listTrashEntries"]["parameters"]["query"]>;
export type RestoreResult = Schemas["RestoreBatchResult"]["results"][number];
export type PurgeResult = Schemas["BatchResult"]["results"][number];

/** Most entries one restore or purge takes (ADR-0009 §4). */
export const MAX_TRASH_BATCH = 100;

const CLIENT = { "x-client": "WORKBENCH" as const };
const AFFECTED = ["trash-entries", "items", "item", "item-counts", "items-by-id", "albums", "album", "album-cells"];

/** T1: one page of the bin. */
export const useTrashEntries = (gameId: string, query: TrashListQuery) =>
  useQuery({
    queryKey: [gameId, "trash-entries", query],
    queryFn: async () =>
      unwrap(await api.GET("/api/games/{game_id}/trash-entries", { params: { path: { game_id: gameId }, query } })),
    placeholderData: keepPreviousData,
  });

const toBody = (entries: readonly TrashEntry[]) => ({
  entries: entries.map(({ kind, id, deletion_generation }) => ({ kind, id, deletion_generation })),
});

function useTrashBatch<R>(gameId: string, send: (body: ReturnType<typeof toBody>) => Promise<{ results: R[] }>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (entries: readonly TrashEntry[]) => (await send(toBody(entries))).results,
    onSettled: () =>
      Promise.all(AFFECTED.map((resource) => client.invalidateQueries({ queryKey: [gameId, resource] }))),
  });
}

/** T2: restores the entries (sources before what was made from them, items before albums). */
export const useRestoreTrash = (gameId: string) =>
  useTrashBatch<RestoreResult>(gameId, async (body) =>
    unwrap(
      await api.POST("/api/games/{game_id}/trash-entries:batch-restore", {
        params: { path: { game_id: gameId }, header: CLIENT },
        body,
      }),
    ),
  );

/** T3: purges the entries for good. */
export const usePurgeTrash = (gameId: string) =>
  useTrashBatch<PurgeResult>(gameId, async (body) =>
    unwrap(
      await api.POST("/api/games/{game_id}/trash-entries:batch-purge", {
        params: { path: { game_id: gameId }, header: CLIENT },
        body,
      }),
    ),
  );
