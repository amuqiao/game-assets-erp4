// Public contract of the products module (pure declarations): the product lifecycle's orchestration (ADR-0043).
import type { Tx } from "@erp4/platform";

export const PRODUCTS_MODULE_ID = "products";
export const PRODUCT_APPLY_JOB_TYPE = "products.apply";

export { PRODUCTS_ERRORS, type ProductsErrorCode } from "./errors.ts";
export { ProductApplication, ProductApplyResult } from "./schemas.ts";

export interface ProductsService {
  /**
   * Counts the entries of the game's plan nobody counted yet (ADR-0043 §1: the api does it after syncing, the reads do
   * not): how many items each would touch and which would no longer fit. In the caller's transaction.
   */
  countImpact(tx: Tx, gameId: string): Promise<void>;
}
