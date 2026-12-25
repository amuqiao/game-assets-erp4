import { AppError, type Audit, type Tx } from "@erp4/platform";
import type { z } from "zod";
import { ItemReviewDecision } from "../contract/schemas.ts";
import type { Catalog } from "../domain/products.ts";
import type { Catalogs } from "./catalog.ts";
import type { ItemRecord, ItemStore } from "./ports.ts";
import { isItemId, issuesError } from "./problems.ts";

export function reviewOf(record: ItemRecord) {
  return {
    status: record.review_status,
    revision: record.review_revision,
    note: record.review_note,
    tags: [...record.review_tags],
  };
}

export function inventoryReview(catalog: Catalog) {
  return {
    required_products: catalog.products.filter((p) => p.review_required).map((p) => p.id),
    status: "INVENTORY" as const,
  };
}

/** 采用不可撤回，因此检查正式原料不需要在后续事务中追踪可变资格。 */
export async function unapproved(
  tx: Tx,
  deps: { catalogs: Catalogs; items: ItemStore },
  gameId: string,
  ids: readonly string[],
): Promise<string[]> {
  const catalog = await deps.catalogs.load(tx, gameId);
  const wanted = [...new Set(ids.filter(isItemId).map((id) => id.toLowerCase()))];
  if (!wanted.length) return [];
  return (await deps.items.records(tx, gameId, wanted))
    .filter((r) => catalog.product(r.product_id)?.review_required && reviewOf(r).status !== "APPROVED")
    .map((r) => r.id);
}

export async function requireApproved(
  tx: Tx,
  deps: { catalogs: Catalogs; items: ItemStore },
  gameId: string,
  ids: readonly string[],
): Promise<void> {
  const candidates = await unapproved(tx, deps, gameId, ids);
  if (candidates.length) throw new AppError("ITEM_NOT_APPROVED", { detail: candidates.join(", ") });
}

export async function reviewItem(
  tx: Tx,
  deps: { catalogs: Catalogs; items: ItemStore; audit: Audit },
  gameId: string,
  itemId: string,
  input: z.output<typeof ItemReviewDecision>,
): Promise<void> {
  const checked = ItemReviewDecision.safeParse(input);
  if (!checked.success)
    throw issuesError(
      "VALIDATION_FAILED",
      checked.error.issues.map((i) => ({
        path: i.path.filter((p): p is string | number => typeof p === "string" || typeof p === "number"),
        code: "NOT_ALLOWED",
        message: i.message,
      })),
    );
  input = checked.data;
  const catalog = await deps.catalogs.load(tx, gameId);
  if (!isItemId(itemId)) throw new AppError("NOT_FOUND");
  const [head] = await deps.items.records(tx, gameId, [itemId.toLowerCase()]);
  if (!head) throw new AppError("NOT_FOUND");
  await deps.catalogs.lockProducts(tx, gameId, [head.product_id]);
  const row = await deps.items.lockForReview(tx, gameId, itemId.toLowerCase());
  if (!row) throw new AppError("NOT_FOUND");
  if (row.deleted_at !== null) throw new AppError("ITEM_DELETED");
  const product = catalog.product(row.product_id);
  if (!product?.review_required) throw new AppError("ITEM_REVIEW_NOT_REQUIRED");
  if (!product.active) throw new AppError("PRODUCT_FROZEN");
  const tags = input.tags ?? [];
  const allowed = product.review_tags?.[input.status === "APPROVED" ? "approved" : "rejected"] ?? [];
  const invalid = tags.flatMap((tag, index) =>
    allowed.includes(tag)
      ? []
      : [{ path: ["tags", index], code: "NOT_ALLOWED" as const, message: `当前决定不允许标签：${tag}` }],
  );
  if (invalid.length) throw issuesError("VALIDATION_FAILED", invalid);
  const before = reviewOf(row);
  if (before.revision !== input.revision) throw new AppError("ITEM_REVIEW_CONFLICT");
  if (before.status === "APPROVED" || before.status === "REFERENCE") throw new AppError("ITEM_REVIEW_FINAL");
  const after = { status: input.status, revision: before.revision + 1, note: input.note ?? null, tags };
  await deps.items.saveReview(tx, gameId, row.id, after);
  const title = row.attributes[product.title_attribute];
  await deps.audit.record(tx, {
    action: "ITEM_REVIEW",
    object: { kind: "ITEM", id: row.id, name: typeof title === "string" ? title : row.id },
    before,
    after,
  });
}
