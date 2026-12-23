// The item trash kind's use cases (ADR-0020 §2–§3, ADR-0023 §4; M5 2B), in the caller's transaction.
// - list: deleted items by deletion time, with `actions` judged as restore and purge judge (sources in the trash;
//   holders).
// - order: locks the batch in the platform lock order (ladder rows → items → album rows → cells) and returns the run
//   order — restore sources first, purge derived first. Purging regrades the items made from it, which reads their
//   ladders: those rows are locked FOR SHARE (in (game, product) order) before any item, as creation does, so a purge
//   and a ladder save (ladder FOR UPDATE → items) never wait on each other in a cycle.
// - restore: back to the library when no direct source is in the trash (in the library, or purged: `{ id, purged }`),
//   and no purged source fills a role the product declares `required_on_restore` (ADR-0020 §3, ADR-0042 §3).
// - purge: holders checked again; the row deleted; the items made from it regraded in the same transaction; a file no
//   row references any more is marked unreferenced (reclaimed later, ADR-0018 §4).

import {
  type ActionState,
  AppError,
  type ErrorRegistry,
  type TrashEntry,
  type TrashListQuery,
  type TrashRestoreOutput,
  type TrashTarget,
  type Tx,
} from "@erp4/platform";
import type { Catalog } from "../domain/products.ts";
import { derivedFirst, sourcesFirst } from "../domain/trash-order.ts";
import { itemNotFound, itemRefOf, trashSnapshot } from "./delete-items.ts";
import type { ItemsDeps } from "./deps.ts";
import { heldError, holdersOf } from "./holders.ts";
import { gradingOf } from "./ladders.ts";
import { judgeRow, specTarget } from "./lifecycle-judge.ts";
import { isItemId } from "./problems.ts";
import type { TrashItemRecord } from "./trash-ports.ts";
import { thumbnailsOf, titleOf } from "./views.ts";

/** `q` as an id suffix: at least 6 hex characters (as `items:search`). */
const ID_SUFFIX = /^[0-9a-f-]{6,}$/i;

function refused(errors: ErrorRegistry, code: string): ActionState {
  const definition = errors.get(code);
  if (definition === undefined) throw new Error(`Action reason ${code} is not a registered error code`);
  return { allowed: false, reason_code: code, reason: definition.title };
}

export async function listDeletedItems(
  tx: Tx,
  deps: ItemsDeps,
  query: TrashListQuery,
): Promise<{ entries: TrashEntry[]; total: number }> {
  const catalog = await deps.catalogs.load(tx, query.game_id);
  const { rows, total } = await deps.trash.listDeleted(tx, {
    game_id: query.game_id,
    ...(query.q === undefined || query.q === ""
      ? {}
      : {
          q: {
            text: query.q,
            titles: catalog.products.map((p) => ({ product_id: p.id, title_attribute: p.title_attribute })),
            id_suffix: ID_SUFFIX.test(query.q),
          },
        }),
    ...(query.deleted_at_from === undefined ? {} : { deleted_from: query.deleted_at_from }),
    ...(query.deleted_at_to === undefined ? {} : { deleted_to: query.deleted_at_to }),
    order: query.order,
    limit: query.limit,
  });
  const ids = rows.map((r) => r.id);
  const thumbnails = await thumbnailsOf(tx, deps.items, catalog, ids);
  const inTrash = await deps.trash.sourcesInTrash(tx, ids);
  const lost = await lostRequiredSources(tx, deps, catalog, rows);
  const held = await holdersOf(tx, deps, catalog, ids);
  const entries = rows.map(
    (record): TrashEntry => ({
      kind: "ITEM",
      id: record.id,
      title: titleOf(catalog, record),
      thumbnail: thumbnailOf(thumbnails.get(record.id)),
      deleted_at: record.deleted_at as Date,
      deletion_generation: record.deletion_generation,
      actions: {
        restore: lost.has(record.id)
          ? refused(deps.errors, "TRASH_SOURCE_PURGED")
          : inTrash.has(record.id)
            ? refused(deps.errors, "TRASH_SOURCE_MISSING")
            : { allowed: true },
        purge: held.has(record.id) ? refused(deps.errors, "ITEM_HAS_HOLDERS") : { allowed: true },
      },
    }),
  );
  return { entries, total };
}

/**
 * For each of `records`, the purged sources it cannot be restored without: those filling a source role its product
 * declares `required_on_restore`.
 */
async function lostRequiredSources(
  tx: Tx,
  deps: ItemsDeps,
  catalog: Catalog,
  records: readonly { id: string; product_id: string }[],
): Promise<Map<string, string[]>> {
  const purged = await deps.trash.purgedSources(
    tx,
    records.map((r) => r.id),
  );
  const lost = new Map<string, string[]>();
  for (const record of records) {
    const required = new Set(
      (catalog.product(record.product_id)?.sources ?? []).filter((s) => s.required_on_restore).map((s) => s.role),
    );
    const gone = (purged.get(record.id) ?? []).filter((s) => required.has(s.role)).map((s) => s.source_item_id);
    if (gone.length > 0) lost.set(record.id, gone);
  }
  return lost;
}

const thumbnailOf = (itemId: string | { item_id: string; render_id: string } | null | undefined) =>
  itemId === null || itemId === undefined ? null : typeof itemId === "string" ? { item_id: itemId } : itemId;

const productKey = (gameId: string, productId: string) => `${gameId}\u0000${productId}`;

/**
 * Locks the ladder rows of every product a purge of `ids` regrades or touches, FOR SHARE in (game, product) order,
 * before any item row. Items made from the batch can be created meanwhile (from a derived item still in the library),
 * so the descendants are read again after each round until no new product turns up; share locks never conflict with
 * each other, and a ladder save holds one row FOR UPDATE before items, so the extra rounds add no cycle.
 */
export async function lockPurgeLadders(tx: Tx, deps: ItemsDeps, gameId: string, ids: readonly string[]): Promise<void> {
  const catalog = await deps.catalogs.load(tx, gameId);
  const locked = new Set<string>();
  for (;;) {
    const touched = [...(await deps.trash.read(tx, gameId, ids)), ...(await deps.trash.descendants(tx, gameId, ids))];
    const fresh = [...new Set(touched.map((r) => r.product_id))]
      .filter((p) => !locked.has(productKey(gameId, p)))
      .sort();
    if (fresh.length === 0) return;
    for (const productId of fresh) {
      const product = catalog.product(productId);
      if (product === undefined) throw new Error(`Item of unknown product ${gameId}/${productId}`);
      if (product.grading && (await deps.ladders.lockShare(tx, gameId, productId)) === undefined)
        throw new Error(`No grade ladder row for ${gameId}/${productId}: the start-up sync did not run`);
      locked.add(productKey(gameId, productId));
    }
  }
}

export async function orderItems(
  tx: Tx,
  deps: ItemsDeps,
  gameId: string,
  ids: readonly string[],
  action: "RESTORE" | "PURGE",
): Promise<string[]> {
  const wanted = [...new Set(ids.filter(isItemId).map((id) => id.toLowerCase()))];
  if (action === "PURGE") await lockPurgeLadders(tx, deps, gameId, wanted);
  const known = (await deps.trash.lock(tx, gameId, wanted)).map((r) => r.id);
  const links = await deps.items.sourcesOf(tx, known);
  const ordered = action === "RESTORE" ? sourcesFirst(known, links) : derivedFirst(known, links);
  const placed = new Set(ordered);
  return [...ordered, ...ids.filter((id) => !placed.has(id.toLowerCase()))];
}

/** The entry's row in the trash with the generation the caller saw: 404, TRASH_NOT_DELETED, TRASH_GENERATION_MISMATCH. */
async function deletedRecord(tx: Tx, deps: ItemsDeps, gameId: string, target: TrashTarget): Promise<TrashItemRecord> {
  const [record] = isItemId(target.id) ? await deps.trash.read(tx, gameId, [target.id]) : [];
  if (record === undefined) throw itemNotFound(target.id);
  if (record.deleted_at === null) throw new AppError("TRASH_NOT_DELETED", { detail: `件 ${record.id}` });
  if (record.deletion_generation !== target.deletion_generation)
    throw new AppError("TRASH_GENERATION_MISMATCH", {
      detail: `你看到的是第 ${target.deletion_generation} 次删除，现在是第 ${record.deletion_generation} 次`,
    });
  return record;
}

export async function restoreItem(
  tx: Tx,
  deps: ItemsDeps,
  gameId: string,
  target: TrashTarget,
): Promise<TrashRestoreOutput | null> {
  const catalog = await deps.catalogs.load(tx, gameId);
  const record = await deletedRecord(tx, deps, gameId, target);
  const lost = (await lostRequiredSources(tx, deps, catalog, [record])).get(record.id);
  if (lost !== undefined)
    throw new AppError("TRASH_SOURCE_PURGED", { detail: `恢复必需的来源件已永久清除：${lost.join("、")}` });
  const inTrash = (await deps.trash.sourcesInTrash(tx, [record.id])).get(record.id);
  if (inTrash !== undefined)
    throw new AppError("TRASH_SOURCE_MISSING", { detail: `来源件在回收站中：${inTrash.join("、")}` });
  // The declaration in effect may have changed while it was in the trash (ADR-0043 §5): it must still fit.
  const spec = catalog.product(record.product_id);
  const [row] = await deps.lifecycle.lock(tx, gameId, [record.id]);
  if (spec !== undefined && row !== undefined) {
    const sources = new Map<string, number>();
    for (const link of await deps.items.sourcesOf(tx, [record.id]))
      sources.set(link.role, (sources.get(link.role) ?? 0) + 1);
    const codes = judgeRow(
      specTarget(spec),
      { ...row, content_size_bytes: row.content_size_bytes },
      row.attributes,
      sources,
    );
    if (codes.length > 0)
      throw new AppError("TRASH_ITEM_NONCOMPLIANT", { detail: `件不合产品当前声明，不能恢复：${codes.join("、")}` });
  }
  const restored = await deps.trash.markRestored(tx, record.id);
  await deps.audit.record(tx, {
    object: itemRefOf(catalog, record),
    action: "ITEM_RESTORE",
    before: trashSnapshot(record),
    after: trashSnapshot(restored),
  });
  return null;
}

/**
 * Regrades `items` (any product of the game) under their ladders, already locked FOR SHARE by `order`; the same grading
 * as creation (`gradingOf`: PENDING under a runtime ladder the code no longer fits).
 */
export async function regrade(
  tx: Tx,
  deps: ItemsDeps,
  catalog: Catalog,
  gameId: string,
  items: readonly { id: string; product_id: string }[],
): Promise<void> {
  const byProduct = new Map<string, string[]>();
  for (const item of items) byProduct.set(item.product_id, [...(byProduct.get(item.product_id) ?? []), item.id]);
  for (const [productId, ids] of [...byProduct].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const product = catalog.product(productId);
    if (product === undefined) throw new Error(`Item of unknown product ${gameId}/${productId}`);
    if (!product.grading) continue;
    const ladder = await deps.ladders.lockShare(tx, gameId, productId);
    if (ladder === undefined) throw new Error(`No grade ladder row for ${gameId}/${productId}`);
    await deps.items.grade(tx, ids, gradingOf(catalog, product, ladder));
  }
}

export async function purgeItem(tx: Tx, deps: ItemsDeps, gameId: string, target: TrashTarget): Promise<void> {
  const catalog = await deps.catalogs.load(tx, gameId);
  const record = await deletedRecord(tx, deps, gameId, target);
  const holders = (await holdersOf(tx, deps, catalog, [record.id])).get(record.id);
  if (holders !== undefined) throw heldError(holders);
  const descendants = await deps.trash.descendants(tx, gameId, [record.id]);
  await deps.images.unpinItems(tx, [record.id]);
  await deps.audio.unpinItems(tx, [record.id]);
  const renderDigests = await deps.items.renderDigests(tx, [record.id]);
  await deps.trash.remove(tx, record.id);
  // Conditions may follow source paths: what was made from it loses the attributes it read (ADR-0023 §4).
  await regrade(tx, deps, catalog, gameId, descendants);
  await deps.trash.unreference(tx, [
    ...renderDigests,
    record.content_sha256,
    ...(record.report_sha256 === null ? [] : [record.report_sha256]),
  ]);
  await deps.audit.record(tx, {
    object: itemRefOf(catalog, record),
    action: "ITEM_PURGE",
    before: { ...trashSnapshot(record), attributes: record.attributes },
  });
}
