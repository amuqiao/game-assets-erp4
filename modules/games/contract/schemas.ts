// Registry resources other modules reuse in their own responses (ADR-0040 §2.1): the product declaration (`Product`, the
// G2 representation, also in the play gateway's W1) and its enums, each a named component defined once.

import { RequestSourceSchema } from "@erp4/platform";
import {
  APPEARANCE_COLORS,
  APPEARANCE_ICONS,
  ATTRIBUTE_ITEM_TYPES,
  ATTRIBUTE_SOURCES,
  ATTRIBUTE_TYPES,
  type GradeDeclaration,
} from "@erp4/sdk";
import { z } from "zod";

export const AttributeType = z.enum(ATTRIBUTE_TYPES).meta({ id: "AttributeType" });
export const AttributeItemType = z.enum(ATTRIBUTE_ITEM_TYPES).meta({ id: "AttributeItemType" });
export const AttributeSource = z.enum(ATTRIBUTE_SOURCES).meta({ id: "AttributeSource" });
export const AppearanceIcon = z.enum(APPEARANCE_ICONS).meta({ id: "AppearanceIcon" });
export const AppearanceColor = z.enum(APPEARANCE_COLORS).meta({ id: "AppearanceColor" });
export const AttributeDeclaration = z
  .strictObject({
    name: z.string(),
    title: z.string(),
    type: AttributeType,
    item_type: AttributeItemType.nullable(),
    constraints: z.strictObject({
      min: z.number().optional(),
      max: z.number().optional(),
      min_length: z.int32().optional(),
      max_length: z.int32().optional(),
      min_items: z.int32().optional(),
      max_items: z.int32().optional(),
    }),
    enum_values: z.array(z.strictObject({ value: z.string(), title: z.string() })).nullable(),
    required: z.boolean(),
    source: AttributeSource,
    unit: z.string().nullable(),
    description: z.string().nullable(),
    key: z.boolean(),
  })
  .meta({ id: "AttributeDeclaration" });

/** What waits for the user on a product (ADR-0043 §3): it is frozen until the plan entry is confirmed. */
export const ProductPlanKind = z.enum(["IMPACT", "RENAME", "DELETE"]).meta({ id: "ProductPlanKind" });
export const ProductChangeCategory = z
  .enum(["LOSSLESS", "IMPACT", "RENAME", "DELETE"])
  .meta({ id: "ProductChangeCategory" });

export const ProductPending = z
  .strictObject({
    kind: ProductPlanKind,
    /** A rename in progress: the product it takes over (set on the new one) or becomes (set on the old one). */
    renamed_from: z.string().nullable(),
    renamed_to: z.string().nullable(),
  })
  .meta({ id: "ProductPending" });

export const Product = z
  .strictObject({
    id: z.string(),
    title: z.string(),
    description: z.string().nullable(),
    attributes: z.array(AttributeDeclaration),
    title_attribute: z.string(),
    /** A STRING attribute holding a one-line description (drawer under the title, card secondary text); null: none. */
    description_attribute: z.string().nullable(),
    /** Attributes lists show by default besides the title, in order; null: not declared, every attribute shown. */
    summary_attributes: z.array(z.string()).nullable(),
    media: z.strictObject({
      content: z.array(z.string()),
      report: z.array(z.string()).nullable(),
      /** The content limit the product declares (bytes); null: the server's default (32 MiB unless configured). */
      max_bytes: z.int().min(1).nullable(),
      /** JSON contents shown field by field with these titles (ADR-0042 §12); null: shown as JSON. */
      fields: z.array(z.strictObject({ key: z.string(), title: z.string() })).nullable(),
      /**
       * An image content that is a horizontal strip of equal frames (ADR-0042 §12): the attribute holding the frame
       * count, the one naming each frame (state names), the one naming the layers stacked as rows top to bottom, and the
       * one holding anchors `name@x,y` (frame-normalized); null: a single picture.
       */
      frames: z
        .strictObject({
          count: z.string(),
          labels: z.string().nullable(),
          layers: z.string().nullable(),
          anchors: z.string().nullable(),
        })
        .nullable(),
      /** An audio content: the MEASURED attribute holding its peak waveform (ADR-0042 §12); null: none. */
      waveform: z.string().nullable(),
      /** An audio content: the BOOLEAN attribute that defaults the player's loop switch (ADR-0042 §4); null: off. */
      loop: z.string().nullable(),
      /**
       * An image content with nine-slice margins (ADR-0042 §12): the four INTEGER attributes holding them in pixels;
       * null: none.
       */
      nine_slice: z
        .strictObject({ top: z.string(), right: z.string(), bottom: z.string(), left: z.string() })
        .nullable(),
    }),
    sources: z.array(
      z.strictObject({
        role: z.string(),
        title: z.string(),
        product_id: z.string(),
        required: z.boolean(),
        many: z.strictObject({ min: z.int32(), max: z.int32() }).nullable(),
        /** Restoring the item is refused once such a source was purged (ADR-0020 §3, ADR-0042 §3). */
        required_on_restore: z.boolean(),
      }),
    ),
    /**
     * A STRING attribute naming the slot the item is for (ADR-0042 §9): allocation prefers the item whose value equals
     * the slot's name; null: none. A preference, never a condition.
     */
    slot_attribute: z.string().nullable(),
    /**
     * What the product's slots in a slot manifest carry (ADR-0042 §10): the JSON Schema 2020-12 of the manifest slot's
     * `spec`; null: the product has no manifest slots.
     */
    slot_spec: z.strictObject({ schema: z.record(z.string(), z.unknown()) }).nullable(),
    /** The workbench offers an import entry (ADR-0042 §12); the import endpoint itself takes any product. */
    importable: z.boolean(),
    review_required: z.boolean().optional(),
    review_tags: z
      .strictObject({
        approved: z.array(z.string().min(1).max(32)).max(12),
        rejected: z.array(z.string().min(1).max(32)).max(12),
      })
      .optional(),
    appearance: z.strictObject({ icon: AppearanceIcon.nullable(), color: AppearanceColor.nullable() }).nullable(),
    /** A change waits for confirmation (the product is frozen); null: none. Registered products the code dropped carry one. */
    pending: ProductPending.nullable(),
  })
  .meta({ id: "Product" });

/** One difference between the effective declaration and the code's (ADR-0043 §3); values as the declaration holds them. */
export const ProductPlanChange = z
  .strictObject({
    category: ProductChangeCategory,
    /** Dotted path: `title`, `attributes.<name>.<field>`, `sources.<role>.<field>`, `media.<field>`, … */
    path: z.string(),
    before: z.unknown(),
    after: z.unknown(),
  })
  .meta({ id: "ProductPlanChange" });

/** What the entry would do to the items; `null` in the plan until the api has counted. */
export const ProductPlanImpact = z
  .strictObject({
    items: z.int().min(0),
    /** Items (trashed ones included) that no longer fit the new declaration, by attributes alone (content is read on apply). */
    noncompliant: z.int().min(0),
    /** Up to 20 of them: id and the problem codes. */
    samples: z.array(z.strictObject({ item_id: z.string(), codes: z.array(z.string()) })),
  })
  .meta({ id: "ProductPlanImpact" });

export const ProductPlanEntry = z
  .strictObject({
    /** The registered product; the old id when the entry is a rename. */
    product_id: z.string(),
    kind: ProductPlanKind,
    renamed_to: z.string().nullable(),
    attribute_renames: z.array(z.strictObject({ from: z.string(), to: z.string() })),
    /** Asked for with `:recheck`: the code's functions changed. */
    recheck: z.boolean(),
    changes: z.array(ProductPlanChange),
    impact: ProductPlanImpact.nullable(),
    /** The `products.apply` Job a confirmation started; null: not confirmed (or that Job ended without finishing it). */
    job_id: z.string().nullable(),
    /** Digest of what is decided; `:apply` must quote it. */
    digest: z.string(),
  })
  .meta({ id: "ProductPlanEntry" });

export const ProductPlan = z
  .strictObject({ entries: z.array(ProductPlanEntry), computed_at: z.iso.datetime().nullable() })
  .meta({ id: "ProductPlan" });

export const ProductChangeRecordCategory = z
  .enum(["REGISTER", "LOSSLESS", "IMPACT", "RENAME", "DELETE"])
  .meta({ id: "ProductChangeRecordCategory" });

/** A change that took effect (ADR-0043 §1): by the start-up sync (lossless, new) or by a confirmed `products.apply`. */
export const ProductChangeRecord = z
  .strictObject({
    id: z.string(),
    product_id: z.string(),
    category: ProductChangeRecordCategory,
    changes: z.array(ProductPlanChange),
    items_affected: z.int().min(0),
    items_trashed: z.int().min(0),
    source: RequestSourceSchema,
    job_id: z.string().nullable(),
    created_at: z.iso.datetime(),
  })
  .meta({ id: "ProductChangeRecord" });

/** What G2 publishes of a declaration (no `pending`). */
export type PublicDecl = Omit<z.output<typeof Product>, "pending">;

/**
 * The normalized declaration: every serializable field the code declares (ADR-0043 §1), stored as the one in effect.
 * G2's representation plus what only the platform reads: a source's `propagate` / `reference` and the default grade
 * ladder.
 */
export type Decl = Omit<PublicDecl, "sources"> & {
  sources: (PublicDecl["sources"][number] & { propagate: boolean; reference: boolean })[];
  /** The code's default ladder; null: the product declares none. */
  default_grades: GradeDeclaration[] | null;
};
