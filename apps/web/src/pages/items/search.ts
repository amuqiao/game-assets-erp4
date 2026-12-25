// The item library's URL state (ADR-0031 §2): product tab, grade filter, attribute conditions (the contract's
// `Condition`, one AND group — `ItemQuery.conditions`), name search, sort, page, view and the open item. Parsed strictly:
// an unknown key or a malformed value is an error page with 「清除参数」, never a silent fallback (roadmap M2 技术自裁).
import { z } from "zod";

const scalar = z.union([z.string(), z.number(), z.boolean()]);
const bounds = z
  .strictObject({ min: z.number().optional(), max: z.number().optional() })
  .refine((b) => b.min !== undefined || b.max !== undefined, "至少给一端")
  // Absent bounds are absent keys, as the contract's `Condition` has them.
  .transform((b): { min?: number; max?: number } => {
    const out: { min?: number; max?: number } = {};
    if (b.min !== undefined) out.min = b.min;
    if (b.max !== undefined) out.max = b.max;
    return out;
  });
const attribute = z.string().min(1);

export const conditionSchema = z.discriminatedUnion("op", [
  z.strictObject({ attribute, op: z.literal("EXISTS") }),
  // On a LIST attribute (not offered by the editor, which never builds it) the value is the whole list.
  z.strictObject({
    attribute,
    op: z.literal("EQ"),
    value: z.union([scalar, z.array(z.union([z.string(), z.number()]))]),
  }),
  z.strictObject({ attribute, op: z.literal("IN"), value: z.array(scalar).min(1) }),
  z.strictObject({ attribute, op: z.literal("NOT_IN"), value: z.array(scalar).min(1) }),
  z.strictObject({ attribute, op: z.literal("RANGE"), value: bounds }),
  z.strictObject({ attribute, op: z.literal("CONTAINS"), value: z.union([z.string(), z.number()]) }),
  z.strictObject({ attribute, op: z.literal("LENGTH"), value: bounds }),
]);

export const FIXED_SORTS = ["created_at", "-created_at", "title", "-title", "grade", "-grade"] as const;
export type FixedSort = (typeof FIXED_SORTS)[number];

/** The first page of the library, newest first; the server's own default sort. */
export const DEFAULT_SORT: FixedSort = "-created_at";
export const PAGE_SIZE = 50;

export const itemsSearch = z.strictObject({
  product: z.string().min(1).optional(),
  review: z.enum(["ALL", "PENDING", "REWORK", "REJECTED", "APPROVED", "REFERENCE"]).optional(),
  grade: z.array(z.string().min(1)).min(1).optional(),
  conditions: z.array(conditionSchema).min(1).max(20).optional(),
  // The router reads `q=12` as a number; a search text is a string either way.
  q: z.union([z.string(), z.number()]).transform(String).pipe(z.string().min(1)).optional(),
  sort: z.enum(FIXED_SORTS).optional(),
  sort_attribute: z.strictObject({ attribute, order: z.enum(["ASC", "DESC"]) }).optional(),
  page: z.int().min(1).optional(),
  view: z.enum(["table", "card"]).optional(),
  // The open object: an item, or a Job reached from an item inside the drawer.
  open: z
    .string()
    .regex(/^(item|job):[0-9a-f-]{36}$/)
    .optional(),
});

export type ItemsSearch = z.output<typeof itemsSearch>;

/** The item page takes no search parameters. */
export const itemPageSearch = z.strictObject({});

/** 报告整页：`step` 定位到第几步（从 1 数，ADR-0034 §8）。 */
export const itemReportSearch = z.strictObject({ step: z.int().min(1).max(99).optional() });

/** What a saved view of the library keeps (ADR-0034 §1): the product tab, filters, sort and view; not page or drawer. */
export const itemsViewSearch = itemsSearch.omit({ page: true, open: true });

export type ItemsView = z.output<typeof itemsViewSearch>;

/** The saved-view part of the URL state, absent keys left out. */
export const itemsViewOf = (search: ItemsSearch, product: string): ItemsView => {
  const { page: _page, open: _open, ...view } = search;
  return { ...view, product };
};
