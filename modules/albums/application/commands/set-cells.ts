// A12 (ADR-0026 §2, ADR-0009 §2): place, replace, remove or clear several cells of a draft at once, all or nothing;
// the revision does not change. Lock order: the items to place (`items.lockAlive`, FOR SHARE, by id) → the album row
// FOR UPDATE → the named cells FOR UPDATE. Every conflict judged on the locked rows is reported at once. Uniqueness
// is decided on the proposed state before writing. Deferred uniqueness allows swaps in a single request.
import { AppError, type Tx } from "@erp4/platform";
import { type CellChange, duplicateConflicts, judgeChanges, requestIssues } from "../../domain/cell-changes.ts";
import { editRefusal } from "../../domain/rules.ts";
import { sourceChanges } from "../../domain/source-changes.ts";
import {
  type AlbumsDeps,
  albumRef,
  issuesError,
  notFound,
  productStatusOf,
  refusalError,
  requireGame,
} from "../deps.ts";
import type { CellRecord } from "../ports.ts";
import { checkSharedOutputs } from "../shared-outputs.ts";
import { unmetCells } from "../spec.ts";
import { cellViews } from "../views.ts";

export async function setCells(
  tx: Tx,
  deps: AlbumsDeps,
  gameId: string,
  albumId: string,
  changes: readonly CellChange[],
  validateOnly: boolean,
) {
  const game = requireGame(deps, gameId);
  const placing = [...new Set(changes.flatMap((c) => (c.item_id === null ? [] : [c.item_id])))];
  const alive = new Map((await deps.items.lockAlive(tx, gameId, placing)).map((i) => [i.id, i.product_id]));
  await deps.items.requireApproved(tx, gameId, placing);

  const album = await deps.store.lock(tx, gameId, albumId, "UPDATE");
  if (album === undefined) throw notFound(albumId);
  const refusal = editRefusal({ state: album.state, deleted: album.deleted_at !== null });
  if (refusal !== null) throw refusalError(refusal);
  const issues = requestIssues(changes);
  if (issues.length > 0) throw issuesError("VALIDATION_FAILED", issues, "请求内重复的格或件");

  const locked = await deps.store.lockCells(
    tx,
    album.id,
    changes.map((c) => c.cell_id),
  );
  const cells = new Map<string, CellRecord>(locked.map((c) => [c.id, c]));
  const notAlive = placing.filter((id) => !alive.has(id));
  const deleted = new Set(
    (await deps.items.facts(tx, gameId, notAlive)).flatMap((f) => (f.deleted_at === null ? [] : [f.id])),
  );
  const status = await productStatusOf(tx, deps, gameId);
  const placedCells = changes.flatMap((c) => {
    const cell = cells.get(c.cell_id);
    const product = c.item_id === null ? undefined : alive.get(c.item_id);
    return cell === undefined || c.item_id === null || product !== cell.product_id
      ? []
      : [{ cell_id: c.cell_id, slot_id: cell.slot_id, product_id: cell.product_id, item_id: c.item_id }];
  });
  const slots = await deps.store.slots(tx, album.id);
  const conflicts = judgeChanges(changes, {
    cells,
    alive,
    deleted,
    active: (productId) => status(productId) === "ACTIVE",
    specUnmet: await unmetCells(tx, deps, gameId, slots, placedCells),
  });
  if (conflicts.length > 0) throw new AppError("ALBUM_CELL_CONFLICT", { extensions: { conflicts } });

  // 请求内已排除重复。持有册锁时，只有未参与本次变化的格可能与新选择冲突。
  const untouched = new Set(placing.length ? await deps.store.itemIds(tx, album.id) : []);
  for (const cell of locked) if (cell.item_id !== null) untouched.delete(cell.item_id);
  const duplicated = new Set(placing.filter((id) => untouched.has(id)));
  if (duplicated.size > 0)
    throw new AppError("ALBUM_CELL_CONFLICT", {
      detail: "件已在本册请求之外的格里",
      extensions: { conflicts: duplicateConflicts(changes, cells, duplicated) },
    });
  await checkSharedOutputs(tx, deps, game, album, slots, changes);
  const ids = new Set(placing);
  for (const cell of locked) if (cell.item_id !== null) ids.add(cell.item_id);
  const sources = sourceChanges(changes, await deps.items.directSources(tx, gameId, [...ids]));
  if (!validateOnly) {
    await deps.store.deferItemUniqueness(tx);
    await deps.store.setItems(tx, changes);
    await deps.store.touch(tx, album.id);
    await deps.audit.record(tx, {
      object: albumRef(album),
      action: "ALBUM_SET_CELLS",
      before: { cells: changes.map((c) => ({ cell_id: c.cell_id, item_id: cells.get(c.cell_id)?.item_id ?? null })) },
      after: { cells: changes.map((c) => ({ cell_id: c.cell_id, item_id: c.item_id })) },
    });
  }
  const written = new Map(changes.map((c) => [c.cell_id, c.item_id]));
  return {
    sources,
    cells: await cellViews(
      tx,
      deps,
      gameId,
      changes.map((c) => {
        const cell = locked.find((l) => l.id === c.cell_id) as (typeof locked)[number];
        return { ...cell, item_id: written.get(c.cell_id) ?? null };
      }),
    ),
  };
}
