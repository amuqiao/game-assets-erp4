// 册's URL state (ADR-0031 §2): the name search, state and fill filters, the sort, page and view. Parsed strictly: an
// unknown key or a malformed value is an error page.
import { z } from "zod";

export const PAGE_SIZE = 50;
export const ALBUM_STATES = ["DRAFT", "PUBLISHED"] as const;
export const SORTS = ["-updated_at", "-created_at", "name"] as const;

export const albumsSearch = z.strictObject({
  // The router reads `q=12` as a number; a name search is a string either way.
  q: z.union([z.string(), z.number()]).transform(String).pipe(z.string().min(1)).optional(),
  state: z.array(z.enum(ALBUM_STATES)).min(1).optional(),
  filled: z.boolean().optional(),
  sort: z.enum(SORTS).optional(),
  page: z.int().min(1).optional(),
  view: z.enum(["table", "card"]).optional(),
});

export type AlbumsSearch = z.output<typeof albumsSearch>;

/** What a saved view keeps (ADR-0034 §1): filters, sort and view, not the page. */
export const albumsViewSearch = albumsSearch.omit({ page: true });

export type AlbumsView = z.output<typeof albumsViewSearch>;

export const albumsViewOf = (search: AlbumsSearch): AlbumsView => {
  const { page: _page, ...view } = search;
  return view;
};
