// List responses (ADR-0007, ADR-0040 §1.2): `{ items, total, page, page_size }`.
import { z } from "zod";

/** The `Page<T>` schema for a collection of `item`. */
export function pageOf<T extends z.ZodType>(item: T) {
  return z.strictObject({
    items: z.array(item),
    total: z.int().min(0),
    page: z.int32().min(1),
    page_size: z.int32().min(1),
  });
}

export interface PageQuery {
  readonly page: number;
  readonly page_size: number;
}

export interface Page<T> {
  readonly items: T[];
  readonly total: number;
  readonly page: number;
  readonly page_size: number;
}

/** Rows to skip for the requested page. */
export function pageOffset(query: PageQuery): number {
  return (query.page - 1) * query.page_size;
}

export function pageResult<T>(items: T[], total: number, query: PageQuery): Page<T> {
  return { items, total, page: query.page, page_size: query.page_size };
}
