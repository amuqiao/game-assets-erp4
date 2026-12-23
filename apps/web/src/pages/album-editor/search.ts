// 册编辑's URL state (ADR-0031 §2): the selected cell, the allocation Job whose plan is previewed and the export Job
// being watched, so a reload, a link or a reread after a `412` keeps them. Parsed strictly.
import { z } from "zod";

const uuid = z.string().regex(/^[0-9a-f-]{36}$/);

export const albumEditorSearch = z.strictObject({
  cell: uuid.optional(),
  plan: uuid.optional(),
  export: uuid.optional(),
  publish: uuid.optional(),
});

export type AlbumEditorSearch = z.output<typeof albumEditorSearch>;
