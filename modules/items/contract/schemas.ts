// Shared item types of the contract (ADR-0040 §1.3, §2.3), defined once: other modules' routes reuse them where they
// show items (Job outputs, album cells and candidates, play shares) or accept an item query (album candidates).
// Declarations only: zod schemas the OpenAPI document and request validation are generated from.
import { ActionState, PAGE_SIZE_DEFAULT, PAGE_SIZE_MAX } from "@erp4/platform";
import { z } from "zod";

/** A safe integer (±(2^53−1)); published as int64. */
const SafeInteger = z.int();
/** A finite double. */
const Decimal = z.number();

/** What a LIST attribute holds and what EQ / IN / CONTAINS compare with. */
const ListElement = z.union([z.string(), SafeInteger, Decimal]);
const Scalar = z.union([z.string(), SafeInteger, Decimal, z.boolean()]);

/** An attribute value, by the attribute's type: STRING / ENUM text, INTEGER, DECIMAL, BOOLEAN or a LIST of scalars. */
export const AttributeValue = z
  .union([z.string(), SafeInteger, Decimal, z.boolean(), z.array(ListElement)])
  .meta({ id: "AttributeValue" });

/** An attribute name, or a source-role path to one (`lead.rarity`), at most 4 levels. */
const AttributePath = z
  .string()
  .regex(/^[a-z][a-z0-9]*(_[a-z0-9]+)*(\.[a-z][a-z0-9]*(_[a-z0-9]+)*){0,3}$/)
  .meta({ description: "属性名，或经来源角色的路径（如 lead.rarity），最多 4 层，不经多件角色" });

function bounds<T extends z.ZodNumber>(bound: T) {
  return z
    .strictObject({ min: bound.optional(), max: bound.optional() })
    .refine((b) => b.min !== undefined || b.max !== undefined, { message: "min 与 max 至少给一个" })
    .refine((b) => b.min === undefined || b.max === undefined || b.min <= b.max, { message: "min 大于 max" });
}

/**
 * One condition on an attribute (ADR-0023 §3), judged by `op`: EQ a scalar (a LIST attribute: the whole list, in order), IN / NOT_IN a non-empty array, RANGE
 * numeric bounds, CONTAINS a list element, LENGTH length bounds, EXISTS nothing. The same schema serves item queries
 * and grade ladders.
 */
export const Condition = z
  .discriminatedUnion("op", [
    z.strictObject({ attribute: AttributePath, op: z.literal("EXISTS") }),
    z.strictObject({ attribute: AttributePath, op: z.literal("EQ"), value: z.union([Scalar, z.array(ListElement)]) }),
    z.strictObject({ attribute: AttributePath, op: z.literal("IN"), value: z.array(Scalar).min(1) }),
    z.strictObject({ attribute: AttributePath, op: z.literal("NOT_IN"), value: z.array(Scalar).min(1) }),
    z.strictObject({ attribute: AttributePath, op: z.literal("RANGE"), value: bounds(z.number()) }),
    z.strictObject({ attribute: AttributePath, op: z.literal("CONTAINS"), value: ListElement }),
    z.strictObject({ attribute: AttributePath, op: z.literal("LENGTH"), value: bounds(z.int32().min(0)) }),
  ])
  .meta({ id: "Condition" });

/** Fields an item still shown in full has (every item not purged). */
const liveSummary = {
  id: z.string(),
  product_id: z.string(),
  /** The value of the product's title attribute. */
  title: z.string(),
  /** A grade id of the product's ladder, or the reserved UNGRADED / PENDING. */
  grade: z.string(),
  recommended: z.boolean(),
  /** The item whose content is the thumbnail, computed on read. */
  thumbnail: z.strictObject({ item_id: z.string(), render_id: z.string().optional() }).nullable(),
  deleted_at: z.iso.datetime().nullable(),
  purged: z.literal(false),
};

/**
 * An item wherever something refers to one: Job outputs, cells, candidates, shares, sources, samples. A purged item
 * (permanently removed) keeps only its id, so references never dangle.
 */
export const ItemSummary = z
  .discriminatedUnion("purged", [
    z.strictObject(liveSummary),
    z.strictObject({ id: z.string(), purged: z.literal(true) }),
  ])
  .meta({ id: "ItemSummary", description: "purged 为 true 时件已永久清除，只剩 id" });

export const ItemReviewStatus = z.enum(["PENDING", "APPROVED", "REJECTED", "REFERENCE"]);
export const ItemReview = z
  .strictObject({
    status: ItemReviewStatus,
    revision: z.int().min(0),
    note: z.string().nullable(),
    tags: z.array(z.string()),
  })
  .meta({ id: "ItemReview" });
export const ItemReviewDecision = z
  .strictObject({
    status: z.enum(["APPROVED", "REJECTED"]),
    revision: z.int().min(0),
    note: z.string().trim().max(2000).optional(),
    tags: z
      .array(
        z
          .string()
          .min(1)
          .max(32)
          .refine((s) => s.trim() === s, "标签不能有首尾空格"),
      )
      .max(12)
      .refine((tags) => new Set(tags).size === tags.length, "标签重复")
      .optional(),
  })
  .meta({ id: "ItemReviewDecision" });

/** A row of an item list: the summary plus attributes, media type, producer and `actions`. */
export const ItemRow = z
  .strictObject({
    ...liveSummary,
    review: ItemReview.optional(),
    attributes: z.record(z.string(), AttributeValue),
    media_type: z.string(),
    producer_job_id: z.string().nullable(),
    created_at: z.iso.datetime(),
    actions: z.strictObject({ delete: ActionState, play: ActionState, review: ActionState.optional() }),
  })
  .meta({ id: "ItemRow" });

export const SortOrder = z.enum(["ASC", "DESC"]).meta({ id: "SortOrder" });

const ITEM_SORT_FIELDS = ["created_at", "recommended", "title", "grade"] as const;
const ITEM_SORTS = [...ITEM_SORT_FIELDS, ...ITEM_SORT_FIELDS.map((f) => `-${f}` as const)] as const;

/** `sort` of a search body (ADR-0006 §1): enum values, earlier first, each field at most once. */
const ItemSort = z
  .array(z.enum(ITEM_SORTS))
  .refine((values) => new Set(values.map((v) => v.replace(/^-/, ""))).size === values.length, {
    message: "排序字段重复",
  });

/** The filters of an item query, shared by `:search` and `:count`. */
export const itemFilters = {
  review_status: z.enum(["PENDING", "APPROVED", "REJECTED", "REFERENCE", "INVENTORY", "ALL"]).optional(),
  /** Read these items by id (at most 200). */
  id: z.array(z.string()).min(1).max(PAGE_SIZE_MAX).optional(),
  product_id: z.string().optional(),
  grade: z.array(z.string()).min(1).optional(),
  recommended: z.boolean().optional(),
  producer_job_id: z.array(z.string()).min(1).optional(),
  /** Items derived from this item (direct sources). */
  source_item_id: z.string().optional(),
  conditions: z.array(Condition).optional(),
  q: z.string().optional(),
  created_at_from: z.iso.datetime().optional(),
  created_at_to: z.iso.datetime().optional(),
};

/**
 * Every list read of items (ADR-0040 §2.3 `ItemQuery`). `conditions`, `grade`, `sort_attribute` and sorting by `title` or
 * `grade` need exactly one `product_id`; `sort_attribute` names a scalar attribute of it and sorts before `sort`.
 */
export const ItemQuery = z
  .strictObject({
    ...itemFilters,
    page: z.int32().min(1).default(1),
    page_size: z.int32().min(1).max(PAGE_SIZE_MAX).default(PAGE_SIZE_DEFAULT),
    sort: ItemSort.optional(),
    sort_attribute: z.strictObject({ attribute: z.string(), order: SortOrder }).optional(),
  })
  .meta({ id: "ItemQuery" });

/**
 * The body of an album's candidate search (A19, ADR-0026 §2): the item query with exactly one product, sorted by the
 * business picking order unless told otherwise (recommended first, then newest).
 */
export const CandidateQuery = ItemQuery.extend({
  product_id: z.string(),
  sort: ItemSort.default(["-recommended", "-created_at"]),
}).meta({ id: "CandidateQuery" });

export type ItemSummary = z.output<typeof ItemSummary>;
export type ItemRow = z.output<typeof ItemRow>;
export type ItemQuery = z.output<typeof ItemQuery>;
export type CandidateQuery = z.output<typeof CandidateQuery>;
export type Condition = z.output<typeof Condition>;
export type AttributeValue = z.output<typeof AttributeValue>;
