// Albums (ADR-0026, ADR-0040 §2.5): the list (A1), create (A2), the album head (A3, with its `ETag`), rename (A4),
// set slots with its `validate_only` check (A6), delete (A7), publish and withdraw (A8, A9), copy (A10), the cells
// (A11), cell writes (A12), allocate (A14), apply a plan with its `validate_only` check (A16), export (A17),
// placements of an item (A18), a cell's candidates (A19), the allocators (G6) and exporters (G7). The head's `ETag` is kept in the
// query result beside the album and sent back as `If-Match` by every head write; writes answer without a new `ETag`,
// so each awaits a fresh read of the head before it settles. A `412` (the album changed meanwhile) rereads the head and
// the cells too; the page tells the viewer. Query keys follow `[game_id, resource, params]` (ADR-0031 §3).
import type { components, operations } from "@erp4/api-types";
import { keepPreviousData, type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { ApiError, api, expectEmpty, unwrap } from "../client.ts";
import type { Job } from "./jobs.ts";

type Schemas = components["schemas"];
export type Album = Schemas["Album"];
export type AlbumRow = Schemas["AlbumRow"];
export type AlbumState = Schemas["AlbumState"];
export type AlbumCells = Schemas["AlbumCells"];
export type Cell = Schemas["Cell"];
export type Slot = Schemas["Slot"];
export type SlotInput = Schemas["SlotInput"];
export type SlotRequirement = Schemas["SlotRequirement"];
export type RemovedCell = Schemas["RemovedCell"];
export type CellConflict = Schemas["CellConflict"];
export type CandidateQuery = Schemas["AlbumCandidateQuery"];
export type CellChange = Schemas["CellChanges"]["changes"][number];
export type AlbumListQuery = NonNullable<operations["listAlbums"]["parameters"]["query"]>;
export type Placement = Schemas["Placement"];
export type Allocator = Schemas["Allocator"];
export type Exporter = Schemas["Exporter"];
export type AllocationMode = Schemas["AllocationMode"];
export type AllocationRequest = Schemas["AllocationRequest"];
export type AlbumImageExport = Schemas["AlbumImageExport"];

/** The album head and the `ETag` it was read with: the next head write's `If-Match`. */
export interface AlbumHead {
  readonly album: Album;
  readonly etag: string;
}

const CLIENT = { "x-client": "WORKBENCH" as const };
const gamePath = (gameId: string) => ({ game_id: gameId });
const albumPath = (gameId: string, albumId: string) => ({ game_id: gameId, album_id: albumId });

const headKey = (gameId: string, albumId: string) => [gameId, "album", albumId];
const cellsKey = (gameId: string, albumId: string) => [gameId, "album-cells", albumId];

/** Whether a failed write was refused because the album changed since its head was read. */
export const isStale = (error: unknown): boolean => error instanceof ApiError && error.status === 412;

/** Rereads what a write changed: the head (new revision and `ETag`), the cells, the candidates and the lists. */
export const refreshAlbum = (client: QueryClient, gameId: string, albumId: string) =>
  Promise.all([
    client.invalidateQueries({ queryKey: headKey(gameId, albumId) }),
    client.invalidateQueries({ queryKey: cellsKey(gameId, albumId) }),
    client.invalidateQueries({ queryKey: [gameId, "album-candidates", albumId] }),
    client.invalidateQueries({ queryKey: [gameId, "albums"] }),
  ]);

/**
 * A head write: sends `If-Match`, settles after the reread; a `412` (changed meanwhile) or a `409` (refused by the
 * album's current state) rereads before the error reaches the page.
 */
function useHeadWrite<V, R>(gameId: string, albumId: string, write: (variables: V, etag: string) => Promise<R>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (variables: V) => {
      const head = client.getQueryData<AlbumHead>(headKey(gameId, albumId));
      if (head === undefined) throw new Error("册头还没有读到，不能修改");
      return write(variables, head.etag);
    },
    onSuccess: () => refreshAlbum(client, gameId, albumId),
    onError: (error) =>
      isStale(error) || (error instanceof ApiError && error.status === 409)
        ? refreshAlbum(client, gameId, albumId)
        : undefined,
  });
}

/** A1: one page of albums. */
export const useAlbums = (gameId: string, query: AlbumListQuery, enabled = true) =>
  useQuery({
    queryKey: [gameId, "albums", query],
    enabled,
    queryFn: async () =>
      unwrap(await api.GET("/api/games/{game_id}/albums", { params: { path: gamePath(gameId), query } })),
    placeholderData: keepPreviousData,
  });

/** A2: a new draft album, optionally with its slots. */
export function useCreateAlbum(gameId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (body: Schemas["AlbumCreation"]) =>
      unwrap(
        await api.POST("/api/games/{game_id}/albums", { params: { path: gamePath(gameId), header: CLIENT }, body }),
      ),
    onSuccess: () => client.invalidateQueries({ queryKey: [gameId, "albums"] }),
  });
}

/** A3: the album head with its `ETag`; an answer without one is an error, not a head that cannot be written. */
export const useAlbum = (gameId: string, albumId: string) =>
  useQuery({
    queryKey: headKey(gameId, albumId),
    queryFn: async (): Promise<AlbumHead> => {
      const result = await api.GET("/api/games/{game_id}/albums/{album_id}", {
        params: { path: albumPath(gameId, albumId) },
      });
      const album = unwrap(result);
      const etag = result.response.headers.get("ETag");
      if (etag === null) throw new Error("册头的响应缺少 ETag");
      return { album, etag };
    },
  });

/** A4: renames the album (merge-patch). */
export const useRenameAlbum = (gameId: string, albumId: string) =>
  useHeadWrite(gameId, albumId, async (name: string, etag) =>
    unwrap(
      await api.PATCH("/api/games/{game_id}/albums/{album_id}", {
        params: { path: albumPath(gameId, albumId), header: { ...CLIENT, "if-match": etag } },
        headers: { "Content-Type": "application/merge-patch+json" },
        body: { name },
      }),
    ),
  );

/** A6 with `validate_only=true`: the cells the new slots would take out, by the same rule as the real write. */
export async function checkAlbumSlots(gameId: string, albumId: string, slots: SlotInput[]): Promise<RemovedCell[]> {
  const data = unwrap(
    await api.POST("/api/games/{game_id}/albums/{album_id}:set-slots", {
      params: { path: albumPath(gameId, albumId), header: CLIENT, query: { validate_only: true } },
      body: { slots },
    }),
  );
  if (!("ok" in data)) throw new Error("set-slots check answered with an album");
  return data.removed;
}

/** A6: sets the slots (the array's order is their order). */
export const useSetAlbumSlots = (gameId: string, albumId: string) =>
  useHeadWrite(gameId, albumId, async (slots: SlotInput[], etag) => {
    const data = unwrap(
      await api.POST("/api/games/{game_id}/albums/{album_id}:set-slots", {
        params: { path: albumPath(gameId, albumId), header: { ...CLIENT, "if-match": etag } },
        body: { slots },
      }),
    );
    if ("ok" in data) throw new Error("set-slots answered with a check result");
    return data;
  });

/** A7 from a list row: reads the head for its `ETag` (a row carries none), then deletes with it as `If-Match`. */
export function useDeleteAlbumRow(gameId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (albumId: string) => {
      const head = await api.GET("/api/games/{game_id}/albums/{album_id}", {
        params: { path: albumPath(gameId, albumId) },
      });
      unwrap(head);
      const etag = head.response.headers.get("ETag");
      if (etag === null) throw new Error("册头的响应缺少 ETag");
      expectEmpty(
        await api.DELETE("/api/games/{game_id}/albums/{album_id}", {
          params: { path: albumPath(gameId, albumId), header: { ...CLIENT, "if-match": etag } },
        }),
      );
    },
    onSettled: () => client.invalidateQueries({ queryKey: [gameId, "albums"] }),
  });
}

/** A7: deletes the album. */
export const useDeleteAlbum = (gameId: string, albumId: string) =>
  useHeadWrite(gameId, albumId, async (_: undefined, etag) =>
    expectEmpty(
      await api.DELETE("/api/games/{game_id}/albums/{album_id}", {
        params: { path: albumPath(gameId, albumId), header: { ...CLIENT, "if-match": etag } },
      }),
    ),
  );

/** 发布审核内容必须由调用方显式传入，避免查询刷新后悄悄改成新版。 */
export type PublishAlbumInput =
  | { readonly kind: "RELEASE"; readonly reviewDigest: string; readonly key: string }
  | { readonly kind: "GENERIC" };

export const usePublishAlbum = (gameId: string, albumId: string) =>
  useHeadWrite(gameId, albumId, async (input: PublishAlbumInput, etag) =>
    unwrap(
      await api.POST("/api/games/{game_id}/albums/{album_id}:publish", {
        params: {
          path: albumPath(gameId, albumId),
          header: {
            ...CLIENT,
            "if-match": input.kind === "RELEASE" ? `"${input.reviewDigest}"` : etag,
            ...(input.kind === "RELEASE" ? { "idempotency-key": input.key } : {}),
          },
        },
      }),
    ),
  );

/** A9: withdraws the published album back to a draft. */
export const useWithdrawAlbum = (gameId: string, albumId: string) =>
  useHeadWrite(gameId, albumId, async (_: undefined, etag) =>
    unwrap(
      await api.POST("/api/games/{game_id}/albums/{album_id}:withdraw", {
        params: { path: albumPath(gameId, albumId), header: { ...CLIENT, "if-match": etag } },
      }),
    ),
  );

/** A10: copies the album (structure and items) into a new draft. */
export function useCopyAlbum(gameId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ albumId, name }: { albumId: string; name?: string }) =>
      unwrap(
        await api.POST("/api/games/{game_id}/albums/{album_id}:copy", {
          params: { path: albumPath(gameId, albumId), header: CLIENT },
          body: name === undefined ? {} : { name },
        }),
      ),
    onSuccess: () => client.invalidateQueries({ queryKey: [gameId, "albums"] }),
  });
}

/** A11: every cell of the album in album order, with `actions.publish` and `actions.export`. */
export const useAlbumCells = (gameId: string, albumId: string) =>
  useQuery({
    queryKey: cellsKey(gameId, albumId),
    queryFn: async () =>
      unwrap(
        await api.GET("/api/games/{game_id}/albums/{album_id}/cells", { params: { path: albumPath(gameId, albumId) } }),
      ),
  });

/**
 * A12: puts in, replaces or takes out items, all or none. Each change carries the item the cell held when read
 * (`expected_item_id`); the contract takes no `If-Match` here (ADR-0009 §2). A refusal (409 `conflicts[]`) rereads the
 * cells, since they changed under the page.
 */
export function useSetAlbumCells(gameId: string, albumId: string, validateOnly = false) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (changes: CellChange[]) =>
      unwrap(
        await api.POST("/api/games/{game_id}/albums/{album_id}:set-cells", {
          params: { path: albumPath(gameId, albumId), header: CLIENT, query: { validate_only: validateOnly } },
          body: { changes },
        }),
      ),
    onSuccess: () => (validateOnly ? undefined : refreshAlbum(client, gameId, albumId)),
    onError: (error) =>
      error instanceof ApiError && error.status === 409 ? refreshAlbum(client, gameId, albumId) : undefined,
  });
}

/** A18: the albums and slots an item is placed in. */
export const useAlbumPlacements = (gameId: string, itemId: string) =>
  useQuery({
    queryKey: [gameId, "album-placements", itemId],
    queryFn: async () =>
      unwrap(
        await api.GET("/api/games/{game_id}/album-placements", {
          params: { path: gamePath(gameId), query: { item_id: itemId, page: 1, page_size: 200 } },
        }),
      ),
  });

/** A19: one page of a cell's candidates — live items of its product not yet in this album, best first. */
export const useAlbumCandidates = (gameId: string, albumId: string, query: CandidateQuery, enabled = true) =>
  useQuery({
    queryKey: [gameId, "album-candidates", albumId, query],
    queryFn: async () =>
      unwrap(
        await api.POST("/api/games/{game_id}/albums/{album_id}/candidates:search", {
          params: { path: albumPath(gameId, albumId), header: CLIENT },
          body: query,
        }),
      ),
    placeholderData: keepPreviousData,
    enabled,
  });

/** The registry's page size: G6 and G7 are whole lists (≤200). */
const WHOLE = { page: 1, page_size: 200 } as const;

/** G6: the allocators, the platform's first; the page filters them by `product_ids` (`[]`: every product). */
export const useAllocators = (gameId: string) =>
  useQuery({
    queryKey: [gameId, "allocators", WHOLE],
    queryFn: async () =>
      unwrap(await api.GET("/api/games/{game_id}/allocators", { params: { path: gamePath(gameId), query: WHOLE } })),
  });

/** G7: the export formats, the platform's generic ZIP first. */
export const useExporters = (gameId: string) =>
  useQuery({
    queryKey: [gameId, "exporters", WHOLE],
    queryFn: async () =>
      unwrap(await api.GET("/api/games/{game_id}/exporters", { params: { path: gamePath(gameId), query: WHOLE } })),
  });

/** A Job a submit answered with; a check result there is a broken answer. */
function acceptedJob(data: Job | { ok: true }): Job {
  if ("ok" in data) throw new Error("submit answered with a check result");
  return data;
}

/**
 * A14: starts an allocation (an object-action Job) under the dialog's idempotency key, with the head's `ETag` as
 * `If-Match`; the plan is the Job's result. A `412` rereads the album.
 */
export const useAllocateAlbum = (gameId: string, albumId: string) =>
  useHeadWrite(gameId, albumId, async ({ request, key }: { request: AllocationRequest; key: string }, etag) =>
    acceptedJob(
      unwrap(
        await api.POST("/api/games/{game_id}/albums/{album_id}:allocate", {
          params: { path: albumPath(gameId, albumId), header: { ...CLIENT, "if-match": etag, "idempotency-key": key } },
          body: request,
        }),
      ),
    ),
  );

/** One entry of a plan (ADR-0026 §3): `item_id` is the cell's value after applying; null stays empty, with a reason. */
const assignment = z.strictObject({
  cell_id: z.string(),
  from_item_id: z.string().nullable(),
  item_id: z.string().nullable(),
  empty_reason: z.strictObject({ code: z.string(), message: z.string() }).nullable(),
});

/** The allocation Job's result: the plan. Not in OpenAPI (`result` is per type), so read strictly here. */
export const allocationResult = z.strictObject({
  album_revision: z.int().min(0),
  mode: z.enum(["EMPTY_ONLY", "ALL"]),
  allocator: z.string(),
  assignments: z.array(assignment),
});

export type AllocationResult = z.output<typeof allocationResult>;
export type Assignment = z.output<typeof assignment>;

/** What an entry does to its cell: replace the item it held, fill an empty cell, or leave it empty (ADR-0026 §3). */
export type AssignmentKind = "replace" | "fill" | "empty";

export const assignmentKind = (entry: Assignment): AssignmentKind =>
  entry.item_id === null ? "empty" : entry.from_item_id === null ? "fill" : "replace";

export function assignmentCounts(result: AllocationResult): Readonly<Record<AssignmentKind, number>> {
  const counts: Record<AssignmentKind, number> = { replace: 0, fill: 0, empty: 0 };
  for (const entry of result.assignments) counts[assignmentKind(entry)] += 1;
  return counts;
}

/** J1: the album's newest succeeded allocation, the plan to bring back (ADR-0040 §3 册编辑); null when none. */
export async function fetchLatestPlan(gameId: string, albumId: string): Promise<Job | null> {
  const data = unwrap(
    await api.GET("/api/games/{game_id}/jobs", {
      params: {
        path: gamePath(gameId),
        query: {
          target_kind: "ALBUM",
          target_id: albumId,
          target_action: "allocate",
          state: ["SUCCEEDED"],
          visibility: ["PUBLIC", "INTERNAL"],
          sort: ["-created_at"],
          page_size: 1,
        },
      },
    }),
  );
  return data.items[0] ?? null;
}

/** A16 with `validate_only=true`: resolves when the plan can still be applied; throws the 409 (`conflicts[]`) if not. */
export async function checkPlan(gameId: string, albumId: string, jobId: string): Promise<void> {
  const data = unwrap(
    await api.POST("/api/games/{game_id}/albums/{album_id}:apply-plan", {
      params: { path: albumPath(gameId, albumId), header: CLIENT, query: { validate_only: true } },
      body: { job_id: jobId },
    }),
  );
  if (!("ok" in data)) throw new Error("apply-plan check answered with an album");
}

/**
 * A16: checks the plan first (`validate_only`, no write), then applies it whole with `If-Match`. Either step's refusal
 * (409 `ALLOCATION_PLAN_STALE` with `conflicts[]`) rereads the album and its cells.
 */
export const useApplyPlan = (gameId: string, albumId: string) =>
  useHeadWrite(gameId, albumId, async (jobId: string, etag) => {
    await checkPlan(gameId, albumId, jobId);
    const data = unwrap(
      await api.POST("/api/games/{game_id}/albums/{album_id}:apply-plan", {
        params: { path: albumPath(gameId, albumId), header: { ...CLIENT, "if-match": etag } },
        body: { job_id: jobId },
      }),
    );
    if ("ok" in data) throw new Error("apply-plan answered with a check result");
    return data;
  });

/** A17: exports the published album (a Job) in `format`, under the dialog's idempotency key. */
export function useExportAlbum(gameId: string, albumId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ format, key, imageExport }: { format: string; key: string; imageExport?: AlbumImageExport }) =>
      acceptedJob(
        unwrap(
          await api.POST("/api/games/{game_id}/albums/{album_id}:export", {
            params: { path: albumPath(gameId, albumId), header: { ...CLIENT, "idempotency-key": key } },
            body: { format, ...(imageExport === undefined ? {} : { image_export: imageExport }) },
          }),
        ),
      ),
    onSuccess: () => client.invalidateQueries({ queryKey: [gameId, "jobs"] }),
  });
}
