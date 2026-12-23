// Query parameter helpers (ADR-0006, ADR-0007, ADR-0004 M1 结论): real types in the contract, text converted with
// z.preprocess; repeated parameters are arrays (`?sort=-created_at&sort=title`), a single value is wrapped.
import { z } from "zod";
import { arrayFromText, booleanFromText, integerFromText } from "../shared/preprocess.ts";

export const PAGE_SIZE_MAX = 200;
export const PAGE_SIZE_DEFAULT = 50;

/** `page`, from 1, default 1. */
export const pageParam = z.preprocess(integerFromText, z.int32().min(1)).default(1);

/** `page_size`, 1–200, default 50. */
export const pageSizeParam = z
  .preprocess(integerFromText, z.int32().min(1).max(PAGE_SIZE_MAX))
  .default(PAGE_SIZE_DEFAULT);

/** The pagination fields every collection GET accepts; spread into the route's strict querystring object. */
export const pageParams = { page: pageParam, page_size: pageSizeParam } as const;

/** An integer query parameter. */
export function integerParam<T extends z.ZodType<number>>(schema: T) {
  return z.preprocess(integerFromText, schema);
}

/** A boolean query parameter written `true` / `false`. */
export function booleanParam() {
  return z.preprocess(booleanFromText, z.boolean());
}

/** A repeated query parameter: one or more values of `item`. */
export function arrayParam<T extends z.ZodType>(item: T, max?: number) {
  const list = z.array(item);
  return z.preprocess(arrayFromText, max === undefined ? list : list.max(max));
}

type SortValue<F extends string> = F | `-${F}`;

/** Every value of a sort enum: each field ascending, then each field descending (`-field`). */
export function sortValues<const F extends readonly [string, ...string[]]>(
  fields: F,
): [SortValue<F[number]>, ...SortValue<F[number]>[]] {
  const values = [...fields, ...fields.map((field) => `-${field}`)] as SortValue<F[number]>[];
  return values as [SortValue<F[number]>, ...SortValue<F[number]>[]];
}

/**
 * `sort` for a collection that ADR-0040 marks sortable: an array of enum values, earlier ones first; the same field
 * may not appear twice (ascending and descending together included).
 */
export function sortParam<const F extends readonly [string, ...string[]]>(fields: F) {
  return arrayParam(z.enum(sortValues(fields))).superRefine((values, ctx) => {
    const seen = new Set<string>();
    for (const [index, value] of values.entries()) {
      const field = value.startsWith("-") ? value.slice(1) : value;
      if (seen.has(field))
        ctx.addIssue({
          code: "custom",
          path: [index],
          message: `排序字段 ${field} 重复`,
          params: { code: "DUPLICATE" },
        });
      seen.add(field);
    }
  });
}
