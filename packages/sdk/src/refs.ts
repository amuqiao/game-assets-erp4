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

/** A piece of image evidence (a generated image and its provider response, ADR-0019). */
export function evidenceRef() {
  return z
    .string()
    .min(1)
    .meta({ [X_REF]: { kind: "IMAGE_EVIDENCE" } satisfies RefMeta });
}

/** A piece of audio evidence (a bought clip as the provider returned it, ADR-0042 §7). */
export function audioEvidenceRef() {
  return z.string().meta({ [X_REF]: { kind: "AUDIO_EVIDENCE" } satisfies RefMeta });
}
