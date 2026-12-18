// The trash resources (ADR-0040 §2.8, §1.5): the kinds as a named enum, an entry, the batch body of T2 / T3 and the
// output of restoring an album.
import { ActionState, batchItems, batchResultOf, TRASH_BATCH_LIMIT } from "@erp4/platform";
import { z } from "zod";

export const TRASH_KINDS = ["ITEM", "ALBUM"] as const;
export type TrashKindName = (typeof TRASH_KINDS)[number];
export const TrashKindSchema = z.enum(TRASH_KINDS).meta({ id: "TrashKind" });

export const TrashEntry = z
  .strictObject({
    kind: TrashKindSchema,
    id: z.string(),
    title: z.string(),
    thumbnail: z.strictObject({ item_id: z.string(), render_id: z.string().optional() }).nullable(),
    deleted_at: z.iso.datetime(),
    /** Only shown here: restore and purge name it so a stale view cannot act on a newer deletion. */
    deletion_generation: z.int32().min(0),
    actions: z.strictObject({ restore: ActionState, purge: ActionState }),
  })
  .meta({ id: "TrashEntry" });

/** T2 / T3: 1–100 entries, each with the generation the caller saw. */
export const TrashBatch = z
  .strictObject({
    entries: batchItems(
      z.strictObject({ kind: TrashKindSchema, id: z.string(), deletion_generation: z.int32().min(0) }),
      TRASH_BATCH_LIMIT,
    ),
  })
  .meta({ id: "TrashBatch" });

/** Restoring an album: the cells cleared because their item is not in the library (ADR-0040 §1.5). */
export const RestoreOutput = z
  .strictObject({
    cleared_cells: z.array(z.strictObject({ slot_id: z.string(), cell_id: z.string(), item_id: z.string() })),
  })
  .meta({ id: "RestoreOutput" });

export const RestoreBatchResult = batchResultOf(RestoreOutput, "RestoreBatchResult");
