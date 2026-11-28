// References inside Job parameters (ADR-0027 §2): plain id strings tagged with `x-ref`, which the JSON Schema keeps
// (zod metadata) so the platform can check and lock referenced items and the workbench can pick them.
import { z } from "zod";
import type { RefKind } from "./enums.ts";

export const X_REF = "x-ref";

export interface RefMeta {
  readonly kind: RefKind;
  /** The product referenced items or grades belong to; absent for evidence. */
  readonly product?: string;
}

/** An item of `product`. */
export function itemRef(product: string) {
  return z.string().meta({ [X_REF]: { kind: "ITEM", product } satisfies RefMeta });
}

/** A grade id of `product`'s ladder. */
export function gradeRef(product: string) {
  return z.string().meta({ [X_REF]: { kind: "GRADE", product } satisfies RefMeta });
}

/** A piece of evidence (a generated image and its provider response, ADR-0019). */
export function evidenceRef() {
  return z.string().meta({ [X_REF]: { kind: "EVIDENCE" } satisfies RefMeta });
}
