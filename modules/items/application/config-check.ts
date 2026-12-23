// The ladder configuration check (Y2; ADR-0023 §4, ADR-0013 §3): every runtime ladder of the game that no longer fits
// the declarations — marked invalid by the api start, or not fitting the running code yet — with the broken conditions.
// The same judgment grades its items PENDING (`gradingOf`) and refuses Jobs with a target grade of the product.
import type { ConfigIssue, Tx } from "@erp4/platform";
import { staleReasons } from "../domain/ladders.ts";
import type { ItemsDeps } from "./deps.ts";

/** Every runtime ladder at once (a game has a handful of products, far below one page). */
const ALL = 10_000;

export async function staleLadderIssues(tx: Tx, deps: ItemsDeps, gameId: string): Promise<ConfigIssue[]> {
  const game = deps.catalogs.game(gameId);
  const title = deps.errors.get("GRADE_LADDER_INVALID")?.title;
  if (title === undefined) throw new Error("GRADE_LADDER_INVALID is not registered");
  const catalog = await deps.catalogs.load(tx, gameId);
  const { rows } = await deps.ladders.list(tx, { game_id: gameId, sources: ["RUNTIME"], offset: 0, limit: ALL });
  return rows.flatMap((row) => {
    const product = catalog.product(row.product_id);
    if (product === undefined) throw new Error(`Ladder row of unknown product ${gameId}/${row.product_id}`);
    if (!product.grading) return [];
    const reasons = staleReasons(catalog, product, row.grades);
    if (reasons.length === 0 && !row.invalid) return [];
    const name = game.products.find((p) => p.id === row.product_id)?.title ?? row.product_id;
    const detail = reasons.length > 0 ? reasons.join("；") : "运行时阶梯已标记失效，等待 api 重启后的同步重新判定";
    return [
      {
        title,
        detail: `产品「${name}」的件待判定：${detail}`,
        object: { kind: "GRADE_LADDER" as const, id: row.product_id, name },
      },
    ];
  });
}
