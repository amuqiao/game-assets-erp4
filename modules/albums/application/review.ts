// 审核只标识当前草稿和实际交付依赖。事务快照由入口建立，发布的最终事务按同一集合加锁后复核。
import { AppError, sha256Hex, type Tx } from "@erp4/platform";
import { canonicalJson } from "../domain/export.ts";
import { orderCells } from "../domain/structure.ts";
import { type AlbumsDeps, productStatusOf, requireGame } from "./deps.ts";
import type { AlbumRecord } from "./ports.ts";
import { releasePolicy } from "./release-formats.ts";
import { slotConditions } from "./spec.ts";

export interface AlbumReview {
  readonly notes: { cell_id: string; message: string }[];
  readonly digest: string;
  readonly productIds: string[];
  readonly itemIds: string[];
}

export async function reviewAlbum(tx: Tx, deps: AlbumsDeps, album: AlbumRecord): Promise<AlbumReview> {
  const game = requireGame(deps, album.game_id);
  const slots = await deps.store.slots(tx, album.id);
  const cells = orderCells(slots, await deps.store.cells(tx, album.id));
  const selected = [...new Set(cells.flatMap((c) => (c.item_id === null ? [] : [c.item_id])))].sort();
  const sources = (await deps.items.directSources(tx, album.game_id, selected)).toSorted((a, b) => {
    const left = canonicalJson(a);
    const right = canonicalJson(b);
    return left < right ? -1 : left > right ? 1 : 0;
  });
  const itemIds = [...new Set([...selected, ...sources.map((s) => s.source_item_id)])].sort();
  const found = new Map((await deps.items.snapshotItems(tx, album.game_id, itemIds)).map((item) => [item.id, item]));
  const productIds = [
    ...new Set([...cells.map((c) => c.product_id), ...[...found.values()].map((i) => i.product_id)]),
  ].sort();
  const status = await productStatusOf(tx, deps, album.game_id);
  const notes = cells.flatMap((cell) => {
    const item = cell.item_id === null ? undefined : found.get(cell.item_id);
    if (!item || item.deleted_at !== null) return [];
    const message = game.products.find((p) => p.id === item.product_id)?.album_review_note?.(item.attributes);
    return message == null ? [] : [{ cell_id: cell.id, message }];
  });
  const content = {
    game_id: album.game_id,
    album: {
      id: album.id,
      name: album.name,
      exporter: album.exporter,
      manifest: album.manifest,
      state: album.state,
      revision: album.revision,
      content_version: album.content_version,
      deleted_at: album.deleted_at?.toISOString() ?? null,
    },
    policy: releasePolicy(game, album) ?? null,
    contracts: (game.asset_contracts ?? []).filter((c) => c.digest === album.manifest?.contract_digest),
    products: productIds.map((id) => ({
      id,
      status: status(id),
      declaration: deps.games.declaredProduct(album.game_id, id) ?? null,
      delivery_roles: game.products.find((p) => p.id === id)?.delivery_roles ?? null,
    })),
    slots: slots.map((slot) => ({
      ...slot,
      conditions: [...new Set(cells.filter((c) => c.slot_id === slot.id).map((c) => c.product_id))]
        .sort()
        .map((product) => ({ product, conditions: slotConditions(game, product, slot.spec) })),
    })),
    cells,
    notes,
    sources,
    items: itemIds.map((id) => {
      const item = found.get(id);
      return item === undefined
        ? { id, missing: true }
        : { ...item, deleted_at: item.deleted_at?.toISOString() ?? null };
    }),
  };
  return { notes, digest: sha256Hex(new TextEncoder().encode(canonicalJson(content))), productIds, itemIds };
}

/** 固定保护集合先锁产品再锁件，册锁由调用者随后获取。禁止发现新依赖后倒序补锁。 */
export async function lockReview(tx: Tx, deps: AlbumsDeps, gameId: string, review: AlbumReview): Promise<void> {
  await deps.games.lockProducts(tx, gameId, [...new Set(review.productIds)].sort());
  const ids = [...new Set(review.itemIds)].sort();
  const locked = new Set((await deps.items.lockAlive(tx, gameId, ids)).map((item) => item.id));
  await deps.items.requireApproved(tx, gameId, ids);
  const missing = ids.filter((id) => !locked.has(id));
  if (missing.length > 0)
    throw new AppError("ITEM_CONTENT_MISSING", { detail: `审核依赖已删除或不存在：${missing.join("、")}` });
}
