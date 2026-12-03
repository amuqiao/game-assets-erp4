// 回收站's URL state (ADR-0031 §2): kind and title search and deleted-after filters (the server filters, T1), the sort,
// the page and the open object (a deleted item in the drawer, or a Job reached from it). Parsed strictly.
import { z } from "zod";
import { openRefPattern } from "../../lib/open-ref.ts";

export const PAGE_SIZE = 50;
export const TRASH_KINDS = ["ITEM", "ALBUM"] as const;
export const SORTS = ["-deleted_at", "deleted_at"] as const;

export const trashSearch = z.strictObject({
  kind: z.array(z.enum(TRASH_KINDS)).min(1).optional(),
  // The router reads `q=12` as a number; a title is a string either way.
  q: z.union([z.string(), z.number()]).transform(String).pipe(z.string().min(1)).optional(),
  from: z.iso.datetime().optional(),
  sort: z.enum(SORTS).optional(),
  page: z.int().min(1).optional(),
  open: z.string().regex(openRefPattern("item", "job")).optional(),
});

export type TrashSearch = z.output<typeof trashSearch>;
