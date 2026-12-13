// The albums configuration checkers (Y2, ADR-0013 §3): problems the code change leaves in albums that exist. Both are
// reported only; nothing is repaired or blocked here (ADR-0042 §9 conditions are checked at placement and publishing,
// not at export).
import type { ConfigChecker } from "@erp4/platform";
import { type AlbumsDeps, albumRef } from "./deps.ts";
import { hasExporter } from "./operators.ts";
import { unmetCells } from "./spec.ts";

type CheckDeps = Pick<AlbumsDeps, "store" | "registry" | "items">;

/** An album whose delivery exporter is no longer declared cannot be published or exported. */
export function exporterGoneChecker(deps: CheckDeps): ConfigChecker {
  return {
    code: "EXPORTER_NOT_FOUND",
    async check(tx, gameId) {
      const game = deps.registry.game(gameId);
      if (game === undefined) return [];
      return (await deps.store.configRows(tx, gameId))
        .filter((row) => !hasExporter(game, row.exporter))
        .map((row) => ({
          title: "册的导出格式已不存在",
          detail: `册「${row.name}」的导出格式 ${row.exporter} 不在游戏声明里`,
          object: albumRef(row),
        }));
    },
  };
}

/** A published album with an item that no longer satisfies its slot's conditions (the declaration changed since). */
export function publishedSpecChecker(
  deps: CheckDeps & Pick<AlbumsDeps, "games" | "jobs" | "audit" | "newId">,
): ConfigChecker {
  return {
    code: "ALBUM_SPEC_UNMET",
    async check(tx, gameId) {
      const issues = [];
      for (const row of await deps.store.configRows(tx, gameId)) {
        if (row.state !== "PUBLISHED" || !row.has_spec) continue;
        const [slots, cells] = [await deps.store.slots(tx, row.id), await deps.store.cells(tx, row.id)];
        const unmet = await unmetCells(
          tx,
          deps,
          gameId,
          slots,
          cells.flatMap((c) =>
            c.item_id === null
              ? []
              : [{ cell_id: c.id, slot_id: c.slot_id, product_id: c.product_id, item_id: c.item_id }],
          ),
        );
        if (unmet.size > 0)
          issues.push({
            title: "已发布的册有件不满足册位的条件",
            detail: `册「${row.name}」有 ${unmet.size} 格的件不满足条件，撤回后换件`,
            object: albumRef(row),
          });
      }
      return issues;
    },
  };
}
