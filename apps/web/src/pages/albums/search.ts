// 册's URL state (ADR-0031 §2): the page. The full list page (filters, sort, cards, new / copy / delete) comes with
// M3 F3; this is the minimal list the editor is reached from. Parsed strictly.
import { z } from "zod";

export const PAGE_SIZE = 50;

export const albumsSearch = z.strictObject({
  page: z.int().min(1).optional(),
});

export type AlbumsSearch = z.output<typeof albumsSearch>;
