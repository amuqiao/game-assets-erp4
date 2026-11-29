// Reads of the play module: G8 (players, from the frozen registry) and P2 (shares; `state` computed on read, `purpose`
// PLAY only unless asked).
import { type Page, type PageQuery, pageOffset, pageResult, type Tx } from "@erp4/platform";
import type { PlayerUse } from "@erp4/sdk";
import type { z } from "zod";
import type { Player, PlayShare, PlayShareState } from "../contract/schemas.ts";
import { type PlayDeps, requireGame } from "./deps.ts";
import type { ShareListFilter } from "./ports.ts";
import { playerView, shareView } from "./views.ts";

export function listPlayers(
  deps: Pick<PlayDeps, "registry">,
  gameId: string,
  query: PageQuery,
): Page<z.output<typeof Player>> {
  const all = (requireGame(deps, gameId).players ?? []).map(playerView);
  const offset = pageOffset(query);
  return pageResult(all.slice(offset, offset + query.page_size), all.length, query);
}

export interface ShareListQuery extends PageQuery {
  readonly state?: readonly PlayShareState[] | undefined;
  readonly purpose?: readonly PlayerUse[] | undefined;
  readonly item_id?: string | undefined;
  readonly player_id?: string | undefined;
  readonly created_at_from?: string | undefined;
  readonly created_at_to?: string | undefined;
  readonly sort?: readonly string[] | undefined;
}

export async function listShares(
  tx: Tx,
  deps: PlayDeps,
  gameId: string,
  query: ShareListQuery,
): Promise<Page<z.output<typeof PlayShare>>> {
  requireGame(deps, gameId);
  const now = deps.now();
  const filter: ShareListFilter = {
    game_id: gameId,
    purposes: query.purpose ?? ["PLAY"],
    ...(query.state === undefined ? {} : { states: query.state }),
    ...(query.item_id === undefined ? {} : { item_id: query.item_id }),
    ...(query.player_id === undefined ? {} : { player_id: query.player_id }),
    ...(query.created_at_from === undefined ? {} : { created_from: new Date(query.created_at_from) }),
    ...(query.created_at_to === undefined ? {} : { created_to: new Date(query.created_at_to) }),
  };
  const { rows, total } = await deps.store.list(tx, {
    filter,
    sort: query.sort ?? ["-created_at"],
    now,
    offset: pageOffset(query),
    limit: query.page_size,
  });
  const summaries = await deps.items.summaries(
    tx,
    gameId,
    rows.map((r) => r.item_id),
  );
  const byId = new Map(summaries.map((s) => [s.id, s]));
  return pageResult(
    rows.map((row) => {
      const summary = byId.get(row.item_id) ?? { id: row.item_id, purged: true as const };
      return shareView(deps.registry.errors, row, summary, now);
    }),
    total,
    query,
  );
}
