// 淘汰已采用的素材前，查它影响哪些册（I2、A18、A3），并按读到的修订撤回已发布的册（A9）。
// 画作通常先做成关卡再入册，因此连同直接由它做成的件一起查。撤回以读到的 ETag 为前提，册变了就拒绝。
import type { components } from "@erp4/api-types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, errorTitle, unwrap } from "../client.ts";
import type { AlbumState } from "./albums.ts";
import type { ItemRow } from "./items.ts";

export interface AffectedAlbum {
  readonly id: string;
  readonly name: string;
  readonly state: AlbumState;
  /** 待改判的素材中，经自身或成品出现在这本册里的。 */
  readonly origins: readonly string[];
  readonly cellCount: number;
  /** 仅已发布的册有：能否撤回与撤回用的 ETag。 */
  readonly release: { readonly etag: string; readonly withdraw: components["schemas"]["ActionState"] } | null;
}

const CLIENT = { "x-client": "WORKBENCH" as const };
const PAGE = 200;
/** 批量改判可能有上百件，限制同时在途的请求数。 */
const CONCURRENCY = 6;

async function eachLimited<T, R>(values: readonly T[], run: (value: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  const lane = async () => {
    while (next < values.length) {
      const at = next++;
      results[at] = await run(values[at] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, values.length) }, lane));
  return results;
}

async function allPages<T>(read: (page: number) => Promise<{ items: T[]; total: number }>): Promise<T[]> {
  const found: T[] = [];
  for (let page = 1; ; page++) {
    const { items, total } = await read(page);
    found.push(...items);
    if (items.length === 0 || found.length >= total) return found;
  }
}

async function readUsage(gameId: string, items: readonly ItemRow[]): Promise<AffectedAlbum[]> {
  const path = { game_id: gameId };
  const holders = new Map<string, Set<string>>();
  await eachLimited(items, async (item) => {
    const derived = await allPages(async (page) =>
      unwrap(
        await api.POST("/api/games/{game_id}/items:search", {
          params: { path, header: CLIENT },
          body: { source_item_id: item.id, review_status: "ALL", page, page_size: PAGE },
        }),
      ),
    );
    // 能删除的件没有被任何册引用，不必再查册位。
    for (const row of [item, ...derived]) {
      if (row.actions.delete.allowed) continue;
      holders.set(row.id, (holders.get(row.id) ?? new Set()).add(item.id));
    }
  });
  const albums = new Map<string, { name: string; state: AlbumState; origins: Set<string>; cells: Set<string> }>();
  await eachLimited([...holders], async ([itemId, origins]) => {
    const placements = await allPages(async (page) =>
      unwrap(
        await api.GET("/api/games/{game_id}/album-placements", {
          params: { path, query: { item_id: itemId, page, page_size: PAGE } },
        }),
      ),
    );
    for (const { album, album_state, cell_id } of placements) {
      const seen = albums.get(album.id) ?? {
        name: album.name,
        state: album_state,
        origins: new Set<string>(),
        cells: new Set<string>(),
      };
      for (const origin of origins) seen.origins.add(origin);
      seen.cells.add(cell_id);
      albums.set(album.id, seen);
    }
  });
  const affected = await eachLimited([...albums], async ([id, album]): Promise<AffectedAlbum> => {
    const base = { id, name: album.name, origins: [...album.origins], cellCount: album.cells.size };
    if (album.state !== "PUBLISHED") return { ...base, state: album.state, release: null };
    const head = await api.GET("/api/games/{game_id}/albums/{album_id}", {
      params: { path: { ...path, album_id: id } },
    });
    const { state, actions } = unwrap(head);
    const etag = head.response.headers.get("ETag");
    if (etag === null) throw new Error("册头的响应缺少 ETag");
    return { ...base, state, release: state === "PUBLISHED" ? { etag, withdraw: actions.withdraw } : null };
  });
  return affected.sort(
    (a, b) => Number(b.state === "PUBLISHED") - Number(a.state === "PUBLISHED") || a.name.localeCompare(b.name),
  );
}

export const useReviewUsage = (gameId: string, items: readonly ItemRow[]) =>
  useQuery({
    queryKey: [gameId, "review-usage", items.map((item) => item.id)],
    queryFn: () => readUsage(gameId, items),
    enabled: items.length > 0,
    // 每次打开弹窗都重新查，ETag 不能沿用上次的。
    gcTime: 0,
  });

/** 逐本撤回，返回未能撤回的册与原因。 */
export function useWithdrawAffected(gameId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (albums: readonly AffectedAlbum[]) => {
      const failed: { id: string; title: string; error: string }[] = [];
      for (const album of albums) {
        if (album.release === null) continue;
        try {
          unwrap(
            await api.POST("/api/games/{game_id}/albums/{album_id}:withdraw", {
              params: {
                path: { game_id: gameId, album_id: album.id },
                header: { ...CLIENT, "if-match": album.release.etag },
              },
            }),
          );
        } catch (error) {
          failed.push({ id: album.id, title: album.name, error: errorTitle(error) });
        }
      }
      return failed;
    },
    onSettled: () =>
      Promise.all(
        ["album", "album-cells", "albums", "album-placements"].map((resource) =>
          client.invalidateQueries({ queryKey: [gameId, resource] }),
        ),
      ),
  });
}
