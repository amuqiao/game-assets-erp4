// Items (ADR-0024, ADR-0007 §2–§3): every item list reads `items:search` (I2), counts read `items:count` (I3); one item
// (I4), its lineage (I5), its original (I6) and its report (I7); the product's grade ladder (L2) for grade titles and
// the grade filter. Query keys follow `[game_id, resource, params]` (ADR-0031 §3). Deleting into the recycle bin, one
// item (I8) or a batch (I9, 207 per item), and the original-file ZIP of a selection (I10, a Job whose files J12 serves).
import type { components } from "@erp4/api-types";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, errorTitle, expectEmpty, unwrap } from "../client.ts";

type Schemas = components["schemas"];
export type ItemQuery = Schemas["ItemQuery"];
export type ItemCountQuery = Schemas["ItemCountQuery"];
export type ItemRow = Schemas["ItemRow"];
export type Item = Schemas["Item"];
export type ItemSummary = Schemas["ItemSummary"];
export type ItemLineage = Schemas["ItemLineage"];
export type ReportDocument = Schemas["ReportDocument"];
export type GradeLadder = Schemas["GradeLadder"];
export type AttributeValue = Schemas["AttributeValue"];

/** The media type of `ReportDocument` (ADR-0023 §2). */
export const REPORT_DOCUMENT_TYPE = "application/vnd.erp4.report+json";

const path = (gameId: string, itemId: string) => ({ path: { game_id: gameId, item_id: itemId } });
/** Read-only POSTs still declare the client (ADR-0039); the middleware sets the same header, the contract types it. */
const postParams = (gameId: string) => ({ path: { game_id: gameId }, header: { "x-client": "WORKBENCH" as const } });

/** I2: one page of items; the previous page stays on screen while the next loads. */
export const useItemSearch = (gameId: string, query: ItemQuery, enabled = true) =>
  useQuery({
    queryKey: [gameId, "items", query],
    queryFn: async () =>
      unwrap(await api.POST("/api/games/{game_id}/items:search", { params: postParams(gameId), body: query })),
    placeholderData: keepPreviousData,
    enabled,
  });

/** Most ids one `items:search { id[] }` takes (ADR-0040 §2.3). */
export const MAX_IDS = 200;

/** I2 by id: one request for a set of items (a page of Job outputs, a Job's inputs, a comparison, a CSV). */
export async function fetchItemsByIds(gameId: string, ids: readonly string[]): Promise<ItemRow[]> {
  if (ids.length > MAX_IDS) throw new Error(`items:search takes at most ${MAX_IDS} ids, got ${ids.length}`);
  const body: ItemQuery = { id: [...ids], page: 1, page_size: MAX_IDS };
  return unwrap(await api.POST("/api/games/{game_id}/items:search", { params: postParams(gameId), body })).items;
}

/**
 * I2 by id for any number of ids: batches of at most 200, one request each (a plan of up to 5000 cells is 25 batches,
 * roadmap M3 技术自裁), as a query keyed by the sorted, distinct ids; disabled while there are none.
 */
export const useItemsByIds = (gameId: string, ids: readonly string[]) => {
  const distinct = [...new Set(ids)].sort();
  return useQuery({
    queryKey: [gameId, "items-by-id", distinct],
    queryFn: async () => {
      const batches: string[][] = [];
      for (let at = 0; at < distinct.length; at += MAX_IDS) batches.push(distinct.slice(at, at + MAX_IDS));
      const rows = (await Promise.all(batches.map((batch) => fetchItemsByIds(gameId, batch)))).flat();
      return new Map(rows.map((row) => [row.id, row]));
    },
    enabled: distinct.length > 0,
  });
};

/** I3: counts grouped by product or grade. */
export const useItemCounts = (gameId: string, query: ItemCountQuery, enabled = true) =>
  useQuery({
    queryKey: [gameId, "item-counts", query],
    queryFn: async () =>
      unwrap(await api.POST("/api/games/{game_id}/items:count", { params: postParams(gameId), body: query })),
    enabled,
  });

/** I4: one item with its direct sources and `actions`. */
export const useItem = (gameId: string, itemId: string | undefined) =>
  useQuery({
    queryKey: [gameId, "item", itemId],
    queryFn: async () =>
      unwrap(await api.GET("/api/games/{game_id}/items/{item_id}", { params: path(gameId, itemId as string) })),
    enabled: itemId !== undefined,
  });

/** I5: the item's lineage, nodes and edges (the page orders them). */
export const useItemLineage = (gameId: string, itemId: string) =>
  useQuery({
    queryKey: [gameId, "item-lineage", itemId],
    queryFn: async () =>
      unwrap(await api.GET("/api/games/{game_id}/items/{item_id}/lineage", { params: path(gameId, itemId) })),
  });

export const itemPng = async (gameId: string, itemId: string) =>
  new Uint8Array(
    unwrap(
      await api.GET("/api/games/{game_id}/items/{item_id}/content", {
        params: path(gameId, itemId),
        parseAs: "arrayBuffer",
      }),
    ),
  );

/** I6 read as text, for previewing a text or JSON original. */
export const useItemText = (gameId: string, itemId: string, enabled: boolean) =>
  useQuery({
    queryKey: [gameId, "item-content-text", itemId],
    queryFn: async () =>
      unwrap(
        await api.GET("/api/games/{game_id}/items/{item_id}/content", {
          params: path(gameId, itemId),
          parseAs: "text",
        }),
      ),
    enabled,
  });

export type Report =
  | { readonly kind: "document"; readonly document: ReportDocument }
  | { readonly kind: "text"; readonly text: string };

/** I7: a `ReportDocument` when the report has its media type, else the report as text. */
export const useItemReport = (gameId: string, itemId: string, mediaType: string | null) =>
  useQuery({
    queryKey: [gameId, "item-report", itemId],
    queryFn: async (): Promise<Report> => {
      const params = path(gameId, itemId);
      if (mediaType !== REPORT_DOCUMENT_TYPE) {
        const text = unwrap(await api.GET("/api/games/{game_id}/items/{item_id}/report", { params, parseAs: "text" }));
        return { kind: "text", text };
      }
      const document = unwrap(await api.GET("/api/games/{game_id}/items/{item_id}/report", { params }));
      if (typeof document !== "object") throw new Error("报告不是 ReportDocument");
      return { kind: "document", document };
    },
    enabled: mediaType !== null,
  });

/** L2: the product's grade ladder (titles of its grades, and the grade filter's choices). */
export const useGradeLadder = (gameId: string, productId: string | undefined) =>
  useQuery({
    queryKey: [gameId, "grade-ladder", productId],
    queryFn: async () =>
      unwrap(
        await api.GET("/api/games/{game_id}/grade-ladders/{product_id}", {
          params: { path: { game_id: gameId, product_id: productId as string } },
        }),
      ),
    enabled: productId !== undefined,
  });

export type BatchDeleteResult = Schemas["BatchResult"]["results"][number];

const CLIENT = { "x-client": "WORKBENCH" as const };
/** What a deletion changes: the lists, counts, the item itself and the bin. */
const DELETED = ["items", "item", "item-counts", "items-by-id", "trash-entries", "album-placements"];

function useInvalidateDeleted(gameId: string) {
  const client = useQueryClient();
  return () => Promise.all(DELETED.map((resource) => client.invalidateQueries({ queryKey: [gameId, resource] })));
}

/** I8: moves the item into the recycle bin; a holder (album, made item, unfinished Job) refuses it with `holders[]`. */
export function useDeleteItem(gameId: string) {
  const invalidate = useInvalidateDeleted(gameId);
  return useMutation({
    mutationFn: async (itemId: string) =>
      expectEmpty(
        await api.DELETE("/api/games/{game_id}/items/{item_id}", {
          params: { path: { game_id: gameId, item_id: itemId }, header: CLIENT },
        }),
      ),
    onSuccess: invalidate,
  });
}

/** I9: deletes up to 200 items, each judged on its own (made items before their sources); one result per item. */
export function useBatchDeleteItems(gameId: string) {
  const invalidate = useInvalidateDeleted(gameId);
  return useMutation({
    mutationFn: async (itemIds: readonly string[]): Promise<BatchDeleteResult[]> =>
      unwrap(
        await api.POST("/api/games/{game_id}/items:batch-delete", {
          params: { path: { game_id: gameId }, header: CLIENT },
          body: { item_ids: [...itemIds] },
        }),
      ).results,
    onSettled: invalidate,
  });
}

/** I10: submits the ZIP of the items' originals under a fresh idempotency key; answers with the export Job. */
export function useExportItems(gameId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (itemIds: readonly string[]) =>
      unwrap(
        await api.POST("/api/games/{game_id}/items:export", {
          params: { path: { game_id: gameId }, header: { ...CLIENT, "idempotency-key": crypto.randomUUID() } },
          body: { item_ids: [...itemIds] },
        }),
      ),
    onSuccess: () => client.invalidateQueries({ queryKey: [gameId, "jobs"] }),
  });
}

export interface ImportInput {
  readonly productId: string;
  readonly attributes: Readonly<Record<string, Schemas["AttributeValue"]>>;
  readonly file: File;
  /** Made once when the dialog opens: a retried request answers with the item the first one made. */
  readonly importKey: string;
}

export interface ImportResult {
  readonly item: Item;
  /** False: the key had already made this item (a retry); it may since have gone into the recycle bin. */
  readonly created: boolean;
}

/**
 * I11: imports one file as an item of an importable product (ADR-0042 §12). `metadata` goes first in the form (the
 * server reads the product's limit from it before the file). The import key only makes network retries idempotent: the
 * same file can be imported again under another name or product with a new key. `201` made the item, `200` found it.
 */
export function useImportItem(gameId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ productId, attributes, file, importKey }: ImportInput): Promise<ImportResult> => {
      const metadata: Schemas["ItemImportMetadata"] = {
        product_id: productId,
        attributes: { ...attributes },
        sources: [],
        import_key: importKey,
      };
      const form = new FormData();
      form.append("metadata", JSON.stringify(metadata));
      form.append("content", file, file.name);
      const answer = await api.POST("/api/games/{game_id}/items:import", {
        params: { path: { game_id: gameId }, header: CLIENT },
        // The typed form describes the parts; the body sent is the FormData built above, in that order.
        body: { metadata, content: "" },
        bodySerializer: () => form,
      });
      return { item: unwrap(answer), created: answer.response.status === 201 };
    },
    onSuccess: () =>
      Promise.all(
        ["items", "item-counts"].map((resource) => client.invalidateQueries({ queryKey: [gameId, resource] })),
      ),
  });
}

/** 人工选片逐项提交各自的版本，保留部分成功和并发修改的明确结果。 */
export function useReviewItems(gameId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({
      items,
      status,
      note,
      tags,
    }: {
      readonly items: readonly ItemRow[];
      readonly status: "APPROVED" | "REJECTED";
      readonly tags: readonly string[];
      readonly note: string;
    }) => {
      const results: { id: string; title: string; error?: string }[] = [];
      for (const item of items) {
        if (!item.review || !item.actions.review?.allowed) {
          results.push({ id: item.id, title: item.title, error: item.actions.review?.reason ?? "这件素材不能审核" });
          continue;
        }
        try {
          expectEmpty(
            await api.PUT("/api/games/{game_id}/items/{item_id}/review", {
              params: { path: { game_id: gameId, item_id: item.id }, header: CLIENT },
              body: {
                status,
                tags: [...tags],
                revision: item.review.revision,
                ...(note.trim() ? { note: note.trim() } : {}),
              },
            }),
          );
          results.push({ id: item.id, title: item.title });
        } catch (error) {
          results.push({ id: item.id, title: item.title, error: errorTitle(error) });
        }
      }
      return results;
    },
    onSettled: () =>
      Promise.all(
        ["items", "item", "item-counts", "items-by-id", "album-cells", "album-candidates", "audit-records"].map(
          (resource) => client.invalidateQueries({ queryKey: [gameId, resource] }),
        ),
      ),
  });
}
