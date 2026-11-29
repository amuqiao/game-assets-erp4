// 册编辑's URL state (ADR-0031 §2): the selected cell, so a reload, a link or a reread after a `412` keeps it. Parsed
// strictly.
import { z } from "zod";

export const albumEditorSearch = z.strictObject({
  cell: z
    .string()
    .regex(/^[0-9a-f-]{36}$/)
    .optional(),
});

export type AlbumEditorSearch = z.output<typeof albumEditorSearch>;
