// Item representations (ADR-0040 §1.3, §2.3): summaries, list rows and details, with the title read from the product's
// title attribute, the thumbnail computed on read (batched candidates and covers) and `actions` judged the same way for rows and
// details (one holder query per batch).
import type { ActionState, ErrorRegistry, References, Tx } from "@erp4/platform";
import type { GameDeclaration } from "@erp4/sdk";
import type { ItemRow, ItemSummary } from "../contract/index.ts";
import type { Catalog } from "../domain/products.ts";
import { roleIndex } from "../domain/products.ts";
import { type ImageCandidate, pickThumbnail } from "../domain/thumbnail.ts";
import type { ItemRecord, ItemStore } from "./ports.ts";
import { referenceHolders } from "./reference-holders.ts";
import { reviewOf } from "./review.ts";

type LiveSummary = Extract<ItemSummary, { purged: false }>;

/** The title attribute's value; an old item whose value no longer is a string shows an empty title. */
export function titleOf(catalog: Catalog, record: Pick<ItemRecord, "product_id" | "attributes">): string {
  const product = catalog.product(record.product_id);
  if (product === undefined) throw new Error(`Item of unknown product ${catalog.game_id}/${record.product_id}`);
  const value = record.attributes[product.title_attribute];
  return typeof value === "string" ? value : "";
}

/** 来源图和模型封面分别批量读取，封面优先（ADR-0024 §4）。 */
export async function thumbnailsOf(
  tx: Tx,
  items: ItemStore,
  catalog: Catalog,
  roots: readonly string[],
): Promise<ReadonlyMap<string, string | { item_id: string; render_id: string } | null>> {
  const byRoot = new Map<string, ImageCandidate[]>(roots.map((id) => [id, []]));
  if (roots.length === 0) return new Map();
  for (const row of await items.imageCandidates(tx, roots)) {
    byRoot.get(row.root)?.push({
      item_id: row.item_id,
      hops: row.hops.map((h) => ({
        role_index: roleIndex(catalog.product(h.product_id), h.role),
        role: h.role,
        position: h.position,
      })),
    });
  }
  const covers = await items.renderCovers(tx, catalog.game_id, roots, "THUMBNAIL");
  return new Map(
    [...byRoot].map(([root, candidates]) => [
      root,
      covers.has(root) ? { item_id: root, render_id: covers.get(root) as string } : pickThumbnail(candidates),
    ]),
  );
}

export function summaryOf(
  catalog: Catalog,
  record: ItemRecord,
  thumbnail: string | { item_id: string; render_id: string } | null,
): LiveSummary {
  return {
    id: record.id,
    product_id: record.product_id,
    title: titleOf(catalog, record),
    grade: record.grade,
    recommended: record.recommended,
    thumbnail: typeof thumbnail === "string" ? { item_id: thumbnail } : thumbnail,
    deleted_at: record.deleted_at?.toISOString() ?? null,
    purged: false,
  };
}

/** Summaries of `ids` in input order; ids with no row (purged, or never existed) are `{ id, purged: true }`. */
export async function summariesOf(
  tx: Tx,
  items: ItemStore,
  catalog: Catalog,
  ids: readonly string[],
  isItemId: (id: string) => boolean,
): Promise<ItemSummary[]> {
  const records = await items.records(tx, catalog.game_id, ids.filter(isItemId));
  const byId = new Map(records.map((r) => [r.id, r]));
  const thumbnails = await thumbnailsOf(
    tx,
    items,
    catalog,
    records.map((r) => r.id),
  );
  return ids.map((id) => {
    const record = byId.get(id);
    return record === undefined
      ? { id, purged: true as const }
      : summaryOf(catalog, record, thumbnails.get(id) ?? null);
  });
}

function refused(errors: ErrorRegistry, code: string): ActionState {
  const definition = errors.get(code);
  if (definition === undefined) throw new Error(`Action reason ${code} is not a registered error code`);
  return { allowed: false, reason_code: code, reason: definition.title };
}

/**
 * Which of `ids` are held, judged as deletion judges (ADR-0020 §1): live derived items and every registered holder
 * (`references`: albums not deleted, inputs of unfinished Jobs); one query per checker for the page (ADR-0040 §2.3).
 */
export async function heldIds(
  tx: Tx,
  deps: { readonly items: ItemStore; readonly references: References },
  ids: readonly string[],
): Promise<ReadonlySet<string>> {
  if (ids.length === 0) return new Set();
  const held = new Set(await deps.items.withLiveDerived(tx, ids));
  for (const h of await referenceHolders(tx, deps, ids)) held.add(h.id);
  return held;
}

/** `delete` and `play` (ADR-0040 §2.3); `held` comes from `heldIds`. */
export function actionsOf(
  errors: ErrorRegistry,
  game: GameDeclaration,
  record: ItemRecord,
  held: boolean,
): ItemRow["actions"] {
  const review = game.products.find((p) => p.id === record.product_id)?.review_required
    ? {
        review:
          record.deleted_at !== null
            ? refused(errors, "ITEM_DELETED")
            : record.review_status === "APPROVED" || record.review_status === "REFERENCE"
              ? refused(errors, "ITEM_REVIEW_FINAL")
              : { allowed: true as const },
      }
    : {};
  if (record.deleted_at !== null)
    return { ...review, delete: refused(errors, "ITEM_DELETED"), play: refused(errors, "ITEM_DELETED") };
  const playable = (game.players ?? []).some((p) => p.uses.includes("PLAY") && p.products.includes(record.product_id));
  return {
    ...review,
    delete: held ? refused(errors, "ITEM_HAS_HOLDERS") : { allowed: true },
    play: playable ? { allowed: true } : refused(errors, "PRODUCT_HAS_NO_PLAYER"),
  };
}

/** List rows for `records` (any order kept), with thumbnails and actions computed for the batch. */
export async function rowsOf(
  tx: Tx,
  deps: { readonly items: ItemStore; readonly errors: ErrorRegistry; readonly references: References },
  game: GameDeclaration,
  catalog: Catalog,
  records: readonly ItemRecord[],
): Promise<ItemRow[]> {
  const ids = records.map((r) => r.id);
  const [thumbnails, held] = [await thumbnailsOf(tx, deps.items, catalog, ids), await heldIds(tx, deps, ids)];
  return records.map((record) => ({
    ...summaryOf(catalog, record, thumbnails.get(record.id) ?? null),
    ...(catalog.product(record.product_id)?.review_required ? { review: reviewOf(record) } : {}),
    attributes: record.attributes as ItemRow["attributes"],
    media_type: record.content.media_type,
    producer_job_id: record.producer_job_id,
    created_at: record.created_at.toISOString(),
    actions: {
      ...actionsOf(deps.errors, game, record, held.has(record.id)),
      ...(catalog.product(record.product_id)?.review_required && !catalog.product(record.product_id)?.active
        ? { review: refused(deps.errors, "PRODUCT_FROZEN") }
        : {}),
    },
  }));
}
