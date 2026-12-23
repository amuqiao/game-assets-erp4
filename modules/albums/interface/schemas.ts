// Request schemas of the albums routes (ADR-0040 §2.5) and the responses no other module reuses. Business rules that
// answer 422 (duplicate products in a slot, count < 1, limits) are the use cases' to judge, not zod's (zod answers 400).

import { CandidateQuery } from "@erp4/mod-items";
import {
  arrayParam,
  booleanParam,
  clientHeaders,
  idempotencyKeyHeader,
  pageParams,
  sortParam,
  validationPassedWith,
} from "@erp4/platform";
import { SLOT_MANIFEST_FORMAT } from "@erp4/sdk";
import { z } from "zod";
import {
  AlbumStateSchema,
  AllocationModeSchema,
  Cell,
  ImageExport,
  ManifestDiff,
  RemovedCell,
  SlotRequirement,
} from "../contract/schemas.ts";

const dateTime = z.iso.datetime();
const AlbumName = z.string().trim().min(1).max(100);

/** A1 filters: `filled` = every cell has an item and there is at least one cell. */
export const AlbumListQuery = z.strictObject({
  id: arrayParam(z.string().min(1), 200).optional(),
  state: arrayParam(AlbumStateSchema).optional(),
  filled: booleanParam().optional(),
  q: z.string().optional(),
  created_at_from: dateTime.optional(),
  created_at_to: dateTime.optional(),
  updated_at_from: dateTime.optional(),
  updated_at_to: dateTime.optional(),
  sort: sortParam(["updated_at", "created_at", "name"]).optional(),
  ...pageParams,
});

/** A new slot: its name and what it asks for. */
export const SlotDraft = z
  .strictObject({
    name: AlbumName,
    requirements: z.array(SlotRequirement),
    spec: z.record(z.string(), z.unknown()).nullable().optional(),
  })
  .meta({ id: "SlotDraft" });

/** A slot as `:set-slots` writes it: an existing one keeps its id (and its cells and items); one without `id` is new. */
export const SlotInput = SlotDraft.extend({ id: z.string().optional() }).meta({ id: "SlotInput" });

/** A2: a name and optionally the slots (templates are expanded by the client). */
export const AlbumCreation = z
  .strictObject({
    name: AlbumName,
    exporter: z.string(),
    contract_digest: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    slots: z.array(SlotDraft).optional(),
  })
  .meta({ id: "AlbumCreation" });

/** A4: JSON Merge Patch of the only flat field. */
export const AlbumPatch = z.strictObject({ name: AlbumName }).meta({ id: "AlbumPatch" });

/** A6: the whole slot structure; array order is position, absent existing slots are removed with their cells. */
export const SlotsUpdate = z.strictObject({ slots: z.array(SlotInput) }).meta({ id: "SlotsUpdate" });

/** A6 `validate_only`: what the structure change would remove (same function as the real request). */
export const SlotsCheck = validationPassedWith({ removed: z.array(RemovedCell) }).meta({ id: "SlotsCheck" });

/** A10: the copy's name (default: derived from the source's). */
export const AlbumCopy = z.strictObject({ name: AlbumName.optional() }).meta({ id: "AlbumCopy" });

/** A12: atomic cell changes, each with the item the client expects the cell to hold now. */
export const CellChanges = z
  .strictObject({
    changes: z
      .array(
        z.strictObject({
          cell_id: z.string(),
          expected_item_id: z.string().nullable(),
          item_id: z.string().nullable(),
        }),
      )
      .min(1)
      .max(200),
  })
  .meta({ id: "CellChanges" });

/** A12 预演和写入都返回格与直接来源的前后绑定。 */
export const ChangedCells = z
  .strictObject({
    cells: z.array(Cell),
    sources: z.array(
      z.strictObject({
        cell_id: z.string(),
        role: z.string(),
        position: z.int32().min(0).nullable(),
        before_item_id: z.string().nullable(),
        after_item_id: z.string().nullable(),
      }),
    ),
  })
  .meta({ id: "ChangedCells" });

/**
 * A14: one allocator (default rule when absent), the mode, and `fill_unmatched` for products that declare a slot
 * attribute: a cell no item is named for takes any item that meets the conditions (default off, ADR-0042 §9).
 */
export const AllocationRequest = z
  .strictObject({
    allocator: z.string().optional(),
    mode: AllocationModeSchema,
    fill_unmatched: z.boolean().optional(),
  })
  .meta({ id: "AllocationRequest" });

/** A16: the allocation Job whose result is the plan. */
export const PlanApplication = z.strictObject({ job_id: z.string() }).meta({ id: "PlanApplication" });

/** A17: the exporter's format; absent, the album's delivery exporter (another format is a projection). */
export const ExportRequest = z
  .strictObject({ format: z.string().optional(), image_export: ImageExport.optional() })
  .meta({ id: "ExportRequest" });

/** A18: the item whose placements are listed. */
export const PlacementQuery = z.strictObject({ item_id: z.string(), ...pageParams });

/** Writes to the album head carry `If-Match` (missing → 428 by the use case, so optional here). */
export const ifMatchHeaders = clientHeaders.extend({ "if-match": z.string().optional() });

const idempotencyKey = idempotencyKeyHeader;

/** `:allocate`: `If-Match` and an optional idempotency key (both optional with `validate_only`). */
export const allocateHeaders = ifMatchHeaders.extend({ "idempotency-key": idempotencyKey });

/** `:export`: an optional idempotency key. */
export const exportHeaders = clientHeaders.extend({ "idempotency-key": idempotencyKey });

/**
 * A19: an item query for the cells of one product (`product_id` required); `slot_id` adds that slot's conditions and,
 * for a product that declares a slot attribute, puts items named for the slot first (ADR-0042 §9).
 */
export const AlbumCandidateQuery = CandidateQuery.extend({ slot_id: z.string().optional() }).meta({
  id: "AlbumCandidateQuery",
});

/** One slot of a manifest: the shape is the contract (ADR-0042 §10); names, products and `spec` are judged with 422. */
const ManifestSlotInput = z.strictObject({
  name: z.string(),
  renamed_from: z.string().optional(),
  product_id: z.string(),
  title: z.string().optional(),
  brief: z.string().optional(),
  target: z.string().optional(),
  part: z.string().nullable().optional(),
  variant: z.int32().min(1).optional(),
  spec: z.record(z.string(), z.unknown()),
});

/**
 * A20: the exporter of the album the manifest creates or must already have, the digest of the manifest the client
 * last applied (`base_digest`, required for an existing album unless `validate_only`), and the manifest itself.
 */
export const ManifestApplication = z
  .strictObject({
    exporter: z.string(),
    base_digest: z.string().optional(),
    manifest: z.strictObject({
      format: z.literal(SLOT_MANIFEST_FORMAT),
      game_id: z.string(),
      pack: z.string(),
      contract_digest: z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .optional(),
      slots: z.array(ManifestSlotInput),
    }),
  })
  .meta({ id: "ManifestApplication" });

/** A20 `validate_only`: the digest and the diff, nothing written. */
export const ManifestCheck = validationPassedWith({ digest: z.string(), diff: ManifestDiff }).meta({
  id: "ManifestCheck",
});
