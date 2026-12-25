// The stock a schedule's condition counts (ADR-0017 §2 「库存条件怎么数」, R4, M5 2A): the product's items not deleted
// (only those whose grade is exactly `grade` when given), items in albums included. A stock that cannot be told is an
// error, never a stock of 0: an unknown product (PRODUCT_NOT_FOUND), a deactivated one (PRODUCT_FROZEN), PENDING
// items or a runtime ladder the code no longer fits (GRADE_LADDER_PENDING), a grade not in the ladder in effect
// (VALIDATION_FAILED at `/grade`; the reserved UNGRADED / PENDING are not grades of a ladder).
import { AppError, type Tx } from "@erp4/platform";
import type { StockQuery } from "../contract/index.ts";
import type { ItemsDeps } from "./deps.ts";

export async function countStock(
  tx: Tx,
  deps: Pick<ItemsDeps, "catalogs" | "stock">,
  gameId: string,
  query: StockQuery,
): Promise<number> {
  const product = (await deps.catalogs.load(tx, gameId)).product(query.product_id);
  if (product === undefined) throw new AppError("PRODUCT_NOT_FOUND", { detail: query.product_id });
  if (!product.active) throw new AppError("PRODUCT_FROZEN", { detail: query.product_id });
  if (query.grade !== undefined && !product.grading)
    throw new AppError("GRADE_NOT_ENABLED", { detail: query.product_id });
  const facts = await deps.stock.read(tx, gameId, query.product_id, query.grade, product.review_required === true);
  if (!product.grading) return facts.stock;
  if (facts.grades === null) throw new Error(`Product ${gameId}/${query.product_id} has no grade ladder row`);
  if (facts.invalid || facts.pending) throw new AppError("GRADE_LADDER_PENDING", { detail: query.product_id });
  if (query.grade !== undefined && !facts.grades.includes(query.grade))
    throw new AppError("VALIDATION_FAILED", {
      detail: `档位 ${query.grade} 不在产品 ${query.product_id} 当前的阶梯里`,
      errors: [{ pointer: "/grade", code: "NOT_ALLOWED", message: "不在当前阶梯里" }],
    });
  return facts.stock;
}
