// Request and response schemas of the items routes (ADR-0040 §2.3) that no other module reuses.
import { ActionState, isUploadedPart, type UploadedPart } from "@erp4/platform";
import { z } from "zod";
import { AttributeValue, Condition, ItemRow, ItemSummary, itemFilters } from "../contract/schemas.ts";

/** A stored file of an item: its digest, size and media type. */
const StoredFile = z.strictObject({ sha256: z.string(), size_bytes: z.int().min(0), media_type: z.string() });

/** An item in full: the row plus content, report and its direct sources. */
export const Item = ItemRow.extend({
  content: StoredFile,
  report: StoredFile.nullable(),
  sources: z.array(
    z.strictObject({
      role: z.string(),
      /** The position within a many-role; null for a single role. */
      position: z.int32().min(0).nullable(),
      item: ItemSummary.nullable(),
      missing: z.boolean(),
    }),
  ),
}).meta({ id: "Item" });

export const CountGroupBy = z.enum(["PRODUCT", "GRADE"]).meta({ id: "CountGroupBy" });

/** `:count`: the item query without paging and sorting, grouped by product or grade. */
export const ItemCountQuery = z.strictObject({ ...itemFilters, group_by: CountGroupBy }).meta({ id: "ItemCountQuery" });

export const ItemCounts = z
  .strictObject({
    groups: z.array(z.strictObject({ key: z.string(), count: z.int().min(0) })),
    total: z.int().min(0),
  })
  .meta({ id: "ItemCounts" });

/** The source chain of an item, most upstream first by `edges`; `nodes` has no display order. */
export const ItemLineage = z
  .strictObject({
    nodes: z.array(ItemSummary),
    edges: z.array(
      z.strictObject({
        item_id: z.string(),
        source_item_id: z.string(),
        role: z.string(),
        position: z.int32().min(0).nullable(),
      }),
    ),
  })
  .meta({ id: "ItemLineage" });

export const GradeLadderSource = z.enum(["CODE", "RUNTIME", "NONE"]).meta({ id: "GradeLadderSource" });

/** A grade: met when every condition of any one group holds. */
export const Grade = z
  .strictObject({ id: z.string(), title: z.string(), groups: z.array(z.array(Condition)) })
  .meta({ id: "Grade" });

export const GradeLadder = z
  .strictObject({
    product_id: z.string(),
    source: GradeLadderSource,
    revision: z.int().min(0),
    grades: z.array(Grade),
    code_default: z.array(Grade).nullable(),
    tombstones: z.array(z.string()),
    updated_at: z.iso.datetime().nullable(),
    actions: z.strictObject({ save: ActionState, reset: ActionState }),
  })
  .meta({ id: "GradeLadder" });

/** Bytes of a download response (ADR-0040 §5.4). */
export const Binary = z.string().meta({ format: "binary" });

const MetricBlock = z.strictObject({
  kind: z.literal("METRIC"),
  label: z.string(),
  value: z.union([z.number(), z.string()]),
  unit: z.string().optional(),
});
const TableBlock = z.strictObject({
  kind: z.literal("TABLE"),
  title: z.string().optional(),
  columns: z.array(z.strictObject({ key: z.string(), label: z.string() })),
  rows: z.array(z.record(z.string(), z.unknown())),
});
const ListBlock = z.strictObject({
  kind: z.literal("LIST"),
  title: z.string().optional(),
  entries: z.array(z.string()),
});

type ReportBlockValue =
  | z.output<typeof MetricBlock>
  | z.output<typeof TableBlock>
  | z.output<typeof ListBlock>
  | { kind: "SECTION"; title: string; blocks: ReportBlockValue[] };

/** One block of a report (ADR-0023 §2); SECTION nests blocks. */
export const ReportBlock: z.ZodType<ReportBlockValue> = z
  .discriminatedUnion("kind", [
    MetricBlock,
    TableBlock,
    ListBlock,
    z.strictObject({
      kind: z.literal("SECTION"),
      title: z.string(),
      get blocks() {
        return z.array(ReportBlock);
      },
    }),
  ])
  .meta({ id: "ReportBlock" });

/** The content of a report attachment whose media type is `application/vnd.erp4.report+json`. */
export const ReportDocument = z.strictObject({ blocks: z.array(ReportBlock) }).meta({ id: "ReportDocument" });

/** `items:import` metadata: the multipart part `metadata` (JSON). */
export const ItemImportMetadata = z
  .strictObject({
    product_id: z.string(),
    attributes: z.record(z.string(), AttributeValue),
    sources: z.array(z.strictObject({ role: z.string(), position: z.int32().min(0).nullable(), item_id: z.string() })),
    /** Business key: the same key with the same content returns the existing item (ADR-0009). */
    import_key: z.string().min(1),
  })
  .meta({ id: "ItemImportMetadata" });

/** JSON text (a multipart field) → the value; text that is not JSON is left for the schema to reject. */
function jsonFromText(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

/** A file part of the form; published as binary. A missing part reads as REQUIRED (the platform's mapping). */
const FilePart = z
  .custom<UploadedPart>(isUploadedPart, {
    params: { code: "TYPE_MISMATCH" },
    error: "应为文件（带文件名的表单部分）",
  })
  .meta({ override: { type: "string", format: "binary" } });

/**
 * `items:import` body (multipart/form-data): `metadata` (a JSON field), `content` and an optional `report` (files whose
 * part `Content-Type` is the media type). The route reads the parts into this shape before validation.
 */
export const ItemImportForm = z
  .strictObject({
    metadata: z.preprocess(jsonFromText, ItemImportMetadata),
    content: FilePart,
    report: FilePart.optional(),
  })
  .meta({ id: "ItemImportForm" });
