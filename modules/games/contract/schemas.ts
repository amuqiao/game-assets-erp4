// Registry resources other modules reuse in their own responses (ADR-0040 §2.1): the product declaration (`Product`, the
// G2 representation, also in the play gateway's W1) and its enums, each a named component defined once.
import {
  APPEARANCE_COLORS,
  APPEARANCE_ICONS,
  ATTRIBUTE_ITEM_TYPES,
  ATTRIBUTE_SOURCES,
  ATTRIBUTE_TYPES,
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

export const Product = z
  .strictObject({
    id: z.string(),
    title: z.string(),
    description: z.string().nullable(),
    attributes: z.array(AttributeDeclaration),
    title_attribute: z.string(),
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
    /** The workbench offers an import entry (ADR-0042 §12); the import endpoint itself takes any product. */
    importable: z.boolean(),
    appearance: z.strictObject({ icon: AppearanceIcon.nullable(), color: AppearanceColor.nullable() }).nullable(),
    deactivated_at: z.iso.datetime().nullable(),
  })
  .meta({ id: "Product" });
