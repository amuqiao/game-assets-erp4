// The request and result of the product apply (G13, ADR-0040 §2.1).
import { z } from "zod";

/** G13: the digest of the plan entry being confirmed, and values for new required `GIVEN` attributes. */
export const ProductApplication = z
  .strictObject({
    plan_digest: z.string().meta({ description: "G12 该条目的 digest" }),
    backfill: z.record(z.string(), z.unknown()).optional(),
  })
  .meta({ id: "ProductApplication" });

export const ProductApplyKind = z.enum(["IMPACT", "RENAME", "DELETE"]);

/** The `products.apply` Job's result. */
export const ProductApplyResult = z.strictObject({
  kind: ProductApplyKind,
  items_affected: z.int().min(0),
  items_trashed: z.int().min(0),
});
