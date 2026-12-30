// The album resources (ADR-0040 §2.5, ADR-0026), defined once: the response schemas of A1–A19, G6 and G7, and the
// result schema of the allocation Job (the plan, ADR-0026 §3). Declarations only: the OpenAPI document and request
// validation are generated from them; M5's trash reuses `Album`.
import { Condition as ItemCondition, ItemSummary } from "@erp4/mod-items";
import { ActionState, ObjectRef, OriginSchema } from "@erp4/platform";
import { ALLOCATION_MODES } from "@erp4/sdk";
import { z } from "zod";

export const ALBUM_STATES = ["DRAFT", "PUBLISHED"] as const;
export type AlbumState = (typeof ALBUM_STATES)[number];

export const AlbumStateSchema = z.enum(ALBUM_STATES).meta({ id: "AlbumState" });
export const AllocationModeSchema = z.enum(ALLOCATION_MODES).meta({ id: "AllocationMode" });

/** Limits of one album (ADR-0026 §2). */
export const ALBUM_LIMITS = { slots: 1000, cells: 5000 } as const;

/** What a slot asks for: `count` items of one product (unique within the slot, count ≥ 1, sorted by product). */
export const SlotRequirement = z.strictObject({ product_id: z.string(), count: z.int32() }).meta({
  id: "SlotRequirement",
  description: "同一册位内 product_id 不重复、count ≥ 1（否则 422 VALIDATION_FAILED）",
});

export const SLOT_STATES = ["ACTIVE", "STALE"] as const;
export const SlotStateSchema = z.enum(SLOT_STATES).meta({ id: "SlotState" });

/**
 * A slot of the album head; its position is its place in `slots`, its cell count the sum of `count`. `spec` is what
 * the manifest gave (null: none), `conditions` the item conditions it means, computed now from the product's
 * declaration; `state` is STALE once the manifest no longer lists the slot (ADR-0042 §10).
 */
export const Slot = z
  .strictObject({
    id: z.string(),
    name: z.string(),
    requirements: z.array(SlotRequirement),
    spec: z.record(z.string(), z.unknown()).nullable(),
    conditions: z.array(ItemCondition),
    state: SlotStateSchema,
    title: z.string().nullable(),
    brief: z.string().nullable(),
    target: z.string().meta({ description: "这个册位的素材给游戏里哪个对象用；清单没写时等于名字（ADR-0044 §4）" }),
    part: z.string().nullable().meta({ description: "多文件组装时的零件名，否则 null" }),
    variant: z.int32().min(1).meta({ description: "轮换序号，每个 (target, part) 从 1 起" }),
  })
  .meta({ id: "Slot" });

/** Optional per-export encoding for one slot of an asset-pack. */
export const ImageExport = z
  .strictObject({
    slot_id: z.string().min(1),
    format: z.enum(["JPEG", "WEBP"]),
    quality: z.int().min(1).max(100),
  })
  .meta({ id: "AlbumImageExport" });
export type ImageExport = z.infer<typeof ImageExport>;

/** The slot manifest an album is bound to: its pack key and the digest of the manifest last applied. */
export const AlbumManifest = z
  .strictObject({
    pack: z.string(),
    digest: z.string(),
    contract_digest: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
  })
  .meta({ id: "AlbumManifest" });

/** The album head (A3, with `ETag`): no field that depends on how the cells are filled. */
export const Album = z
  .strictObject({
    id: z.string(),
    name: z.string(),
    exporter: z.string(),
    release_formats: z.array(z.string()),
    archives: z.array(
      z.strictObject({ format: z.string(), sha256: z.string().regex(/^[0-9a-f]{64}$/), size: z.int().positive() }),
    ),
    manifest: AlbumManifest.nullable(),
    state: AlbumStateSchema,
    revision: z.int().min(0),
    slots: z.array(Slot),
    published_at: z.iso.datetime().nullable(),
    created_at: z.iso.datetime(),
    deleted_at: z.iso.datetime().nullable(),
    actions: z.strictObject({
      edit: ActionState,
      withdraw: ActionState,
      allocate: ActionState,
      copy: ActionState,
      delete: ActionState,
    }),
  })
  .meta({ id: "Album" });

export const AlbumFill = z
  .strictObject({ cell_count: z.int32().min(0), filled_count: z.int32().min(0) })
  .meta({ id: "AlbumFill" });

/** A row of the album list (A1, no `ETag`); `fill` and `cover` are computed for the whole page in batch. */
export const AlbumRow = z
  .strictObject({
    id: z.string(),
    name: z.string(),
    state: AlbumStateSchema,
    revision: z.int().min(0),
    slot_count: z.int32().min(0),
    fill: AlbumFill,
    cover: z.strictObject({ item_id: z.string() }).nullable(),
    created_at: z.iso.datetime(),
    /** Placements included. */
    updated_at: z.iso.datetime(),
    actions: z.strictObject({ copy: ActionState, delete: ActionState }),
  })
  .meta({ id: "AlbumRow" });

/** One cell: one item of its product, or empty. */
export const Cell = z
  .strictObject({ id: z.string(), slot_id: z.string(), product_id: z.string(), item: ItemSummary.nullable() })
  .meta({ id: "Cell" });

/** Why a slot or a cell stops the publishing: `cell_id` is absent for a slot problem. */
export const AlbumCellProblem = z
  .strictObject({
    slot_index: z.int32().min(0).optional(),
    cell_id: z.string().optional(),
    code: z.string().meta({
      description:
        "SLOT_STALE、CELL_SPEC_MISMATCH、ITEM_NOT_APPROVED，或交付映射报的码（如 GRID_MISMATCH、NOT_CANONICAL）",
    }),
    message: z.string(),
    unapproved_item_ids: z
      .array(z.string())
      .min(1)
      .optional()
      .meta({ description: "仅 ITEM_NOT_APPROVED：这一格未采用的素材，即格内的件或它的直接来源" }),
  })
  .meta({ id: "AlbumCellProblem" });

/** Every cell of the album in order (A11, ≤5000, no paging, no `ETag`) and the actions that depend on the filling. */
export const AlbumCells = z
  .strictObject({
    review_digest: z.string(),
    review_album: z.strictObject({
      notes: z
        .array(z.strictObject({ cell_id: z.string(), message: z.string() }))
        .meta({ description: "按册序排列的非阻断审核提示" }),
      name: z.string(),
      slots: z.array(z.strictObject({ id: z.string(), name: z.string() })),
    }),
    cells: z.array(Cell),
    actions: z.strictObject({ publish: ActionState, export: ActionState }),
    /** Slots gone from the manifest and cells whose item no longer meets the slot's conditions (ADR-0042 §9). */
    problems: z.array(AlbumCellProblem),
  })
  .meta({ id: "AlbumCells" });

/** A cell `:set-slots` would remove with its item (the `validate_only` preview, not a problem member). */
export const RemovedCell = z
  .strictObject({ slot_id: z.string(), cell_id: z.string(), item: ItemSummary })
  .meta({ id: "RemovedCell" });

/** Where an item is placed (A18): the album as a neutral reference, its state, the slot and its index, the cell. */
export const Placement = z
  .strictObject({
    album: ObjectRef,
    album_state: AlbumStateSchema,
    slot_id: z.string(),
    slot_index: z.int32().min(0),
    cell_id: z.string(),
    item_id: z.string(),
  })
  .meta({ id: "Placement" });

/** An allocator (G6): the platform's `recommended_first` first (`product_ids = []`: every product), then the game's. */
export const Allocator = z
  .strictObject({
    id: z.string(),
    title: z.string(),
    description: z.string(),
    origin: OriginSchema,
    product_ids: z.array(z.string()),
    default: z.boolean(),
  })
  .meta({ id: "Allocator" });

/** An export format (G7): the platform's generic ZIP first, then the game's exporters. */
export const Exporter = z
  .strictObject({
    album_kind: z.enum(["LEVELS", "ASSETS", "GENERAL"]).nullable(),
    format: z.string(),
    title: z.string(),
    description: z.string(),
    origin: OriginSchema,
    products: z.array(z.string()).optional(),
    release_formats: z.array(z.string()).optional(),
    contracts: z
      .array(
        z.strictObject({
          id: z.string(),
          version: z.int().positive(),
          digest: z.string(),
          slots: z.array(
            z.strictObject({
              name: z.string(),
              optional: z.boolean(),
              product_id: z.string(),
              outputs: z.array(
                z.strictObject({
                  role: z.string(),
                  key: z.string(),
                  product_id: z.string(),
                  spec: z.record(z.string(), z.unknown()),
                }),
              ),
            }),
          ),
        }),
      )
      .optional(),
  })
  .meta({ id: "Exporter" });

/** Why a cell of the plan stays empty: business wording shown as is (ADR-0041 准入第 3 条例外). */
export const EmptyReason = z.strictObject({ code: z.string(), message: z.string() }).meta({ id: "EmptyReason" });

/**
 * The allocation Job's result: the plan (ADR-0026 §3). `item_id` is the cell's value after applying (null = stays
 * empty, with the reason); cells that keep their item are not listed; `from_item_id` is what the cell held when the
 * plan was computed, which `:apply-plan` checks cell by cell (entries with both null are not checked).
 */
export const AllocationResult = z
  .strictObject({
    album_revision: z.int().min(0),
    mode: AllocationModeSchema,
    allocator: z.string(),
    assignments: z.array(
      z.strictObject({
        cell_id: z.string(),
        from_item_id: z.string().nullable(),
        item_id: z.string().nullable(),
        empty_reason: EmptyReason.nullable(),
      }),
    ),
  })
  .meta({ id: "AllocationResult" });

export type Album = z.output<typeof Album>;
export type AlbumRow = z.output<typeof AlbumRow>;
export type Cell = z.output<typeof Cell>;
export type AlbumCells = z.output<typeof AlbumCells>;
export type RemovedCell = z.output<typeof RemovedCell>;
export type Placement = z.output<typeof Placement>;
export type Allocator = z.output<typeof Allocator>;
export type Exporter = z.output<typeof Exporter>;
export type AllocationResult = z.output<typeof AllocationResult>;

/** What one application of a slot manifest changes (ADR-0042 §10); a slot with several changes appears under each. */
export const ManifestDiff = z
  .strictObject({
    added: z.array(z.strictObject({ name: z.string(), product_id: z.string() })),
    updated: z.array(
      z.strictObject({
        name: z.string(),
        fields: z.array(z.string()).meta({ description: "变了的字段：spec、title、brief、target、part、variant" }),
      }),
    ),
    renamed: z.array(z.strictObject({ from: z.string(), to: z.string() })),
    stale: z.array(z.strictObject({ name: z.string() })),
    revived: z.array(z.strictObject({ name: z.string() })),
    product_changed: z.array(
      z.strictObject({
        name: z.string(),
        from_product_id: z.string(),
        to_product_id: z.string(),
        removed_item_id: z.string().nullable(),
      }),
    ),
    conflicts: z.array(z.strictObject({ name: z.string(), cell_id: z.string(), item_id: z.string() })),
  })
  .meta({
    id: "ManifestDiff",
    description:
      "stale：清单里已不存在的槽，保留到册位被移除；conflicts：格里的件不满足新条件，只列出、不移出；product_changed：旧格连件移出，建新空格",
  });

/**
 * A20's result: the album as it is now, the manifest digest the album holds afterwards (the one to send as
 * `base_digest` next time) and the diff. An empty diff writes nothing and the digest is the one already held.
 */
export const ManifestApplied = z
  .strictObject({ album: Album, digest: z.string(), diff: ManifestDiff })
  .meta({ id: "ManifestApplied" });
