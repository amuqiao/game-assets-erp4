// The `items` schema (ADR-0012 §1, ADR-0018, ADR-0023 §4, ADR-0024; columns in the module README). Cross-module
// references (`product_id`, `producer_job_id`) are plain ids; `item_sources.source_item_id` has no foreign key so a
// purged source leaves its derived items readable (`{ id, purged: true }`).
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const itemsSchema = pgSchema("items");

const at = (name: string) => timestamp(name, { withTimezone: true });
const bytes = (name: string) => bigint(name, { mode: "number" });

export const items = itemsSchema.table(
  "items",
  {
    id: uuid("id").primaryKey(),
    game_id: text("game_id").notNull(),
    product_id: text("product_id").notNull(),
    /** Typed by the product's declaration; an absent optional attribute has no key (never JSON null). */
    attributes: jsonb("attributes").notNull(),
    content_sha256: text("content_sha256").notNull(),
    content_size_bytes: bytes("content_size_bytes").notNull(),
    /** The content's media type, a column so lineage walks can find images (thumbnails, ADR-0024 §4). */
    media_type: text("media_type").notNull(),
    report_sha256: text("report_sha256"),
    report_size_bytes: bytes("report_size_bytes"),
    report_media_type: text("report_media_type"),
    /** A grade id of the product's ladder, or the reserved UNGRADED / PENDING. */
    grade: text("grade").notNull(),
    recommended: boolean("recommended").notNull(),
    review_status: text("review_status").notNull().default("PENDING"),
    review_revision: integer("review_revision").notNull().default(0),
    review_note: text("review_note"),
    review_tags: jsonb("review_tags").notNull().default(sql`'[]'::jsonb`),
    producer_job_id: uuid("producer_job_id"),
    /** Business key of `items:import` (ADR-0009): unique per game. */
    import_key: text("import_key"),
    created_at: at("created_at").notNull(),
    deleted_at: at("deleted_at"),
    deletion_generation: integer("deletion_generation").notNull().default(0),
    /** Why a confirmed product change moved the item to the trash (problem codes, ADR-0043 §5); null for a deletion by hand. */
    deletion_reason: text("deletion_reason"),
  },
  (t) => [
    check("items_attributes_object", sql`jsonb_typeof(${t.attributes}) = 'object'`),
    check("items_content_sha256", sql`${t.content_sha256} ~ '^[0-9a-f]{64}$'`),
    check("items_content_size", sql`${t.content_size_bytes} >= 0`),
    check(
      "items_report_complete",
      sql`(${t.report_sha256} IS NULL) = (${t.report_size_bytes} IS NULL) AND (${t.report_sha256} IS NULL) = (${t.report_media_type} IS NULL)`,
    ),
    check("items_report_sha256", sql`${t.report_sha256} IS NULL OR ${t.report_sha256} ~ '^[0-9a-f]{64}$'`),
    check("items_review_status", sql`${t.review_status} IN ('PENDING', 'APPROVED', 'REJECTED', 'REFERENCE')`),
    check("items_review_tags", sql`jsonb_typeof(${t.review_tags}) = 'array'`),
    check("items_review_revision", sql`${t.review_revision} >= 0`),
    check("items_deletion_generation", sql`${t.deletion_generation} >= 0`),
    // `grade` is deliberately in no index: a regrade then rewrites rows as heap-only (HOT) updates, with the table's
    // fillfactor 50 (migration 0004) leaving room on each page — half the time of updating every index entry.
    index("items_game_product_created").on(t.game_id, t.product_id, t.created_at),
    index("items_game_created").on(t.game_id, t.created_at, t.id),
    // Conditions only use containment (`@>`): jsonb_path_ops is smaller and cheaper to maintain than the default class.
    index("items_attributes").using("gin", sql`${t.attributes} jsonb_path_ops`),
    // Sparse columns get partial indexes: rows without a value add no entry (cheaper regrades and imports).
    index("items_producer_job").on(t.producer_job_id).where(sql`${t.producer_job_id} IS NOT NULL`),
    index("items_content_sha256").on(t.content_sha256),
    index("items_report_sha256").on(t.report_sha256).where(sql`${t.report_sha256} IS NOT NULL`),
    uniqueIndex("items_game_import_key").on(t.game_id, t.import_key).where(sql`${t.import_key} IS NOT NULL`),
  ],
);

export const itemSources = itemsSchema.table(
  "item_sources",
  {
    item_id: uuid("item_id").notNull(),
    role: text("role").notNull(),
    /** Order within a many-role from 0; a single role stores 0 (null in the API). */
    position: integer("position").notNull(),
    /** No foreign key: a purged source stays referenced by id. */
    source_item_id: uuid("source_item_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.item_id, t.role, t.position] }),
    foreignKey({ columns: [t.item_id], foreignColumns: [items.id], name: "item_sources_item" }).onDelete("cascade"),
    check("item_sources_position", sql`${t.position} >= 0`),
    index("item_sources_source").on(t.source_item_id),
  ],
);

/** The original-file ledger (ADR-0018 §1): registered before the object is written, reclaimed once long unreferenced. */
export const blobs = itemsSchema.table(
  "blobs",
  {
    sha256: text("sha256").primaryKey(),
    size_bytes: bytes("size_bytes").notNull(),
    /** Null while some item references it; the time it became (or was registered) unreferenced otherwise. */
    unreferenced_since: at("unreferenced_since"),
  },
  (t) => [
    check("blobs_sha256", sql`${t.sha256} ~ '^[0-9a-f]{64}$'`),
    check("blobs_size", sql`${t.size_bytes} >= 0`),
    index("blobs_unreferenced").on(t.unreferenced_since).where(sql`${t.unreferenced_since} IS NOT NULL`),
  ],
);

/** One row per product (ADR-0023 §4): the rules in effect, read under a lock by every item creation. */
export const gradeLadders = itemsSchema.table(
  "grade_ladders",
  {
    game_id: text("game_id").notNull(),
    product_id: text("product_id").notNull(),
    /** `CODE`: the code default is in effect; `NONE`: the product declares none; `RUNTIME`: saved in the workbench. */
    source: text("source").notNull(),
    /** The grades in effect, highest first (`Grade[]`). */
    grades: jsonb("grades").notNull(),
    /** Digest of `{ source, grades }` in effect. */
    digest: text("digest").notNull(),
    /**
     * Digest of the code default as last synced (`{ source, grades }` of `CODE` / `NONE`): start-up compares it with the
     * code's, also under a runtime ladder; part of the ETag (ADR-0023 §4).
     */
    code_digest: text("code_digest").notNull(),
    /** A runtime ladder the code no longer fits: the product's items are PENDING (GRADE_LADDER_INVALID). */
    invalid: boolean("invalid").notNull().default(false),
    /** Bumped whenever the rules change; part of the ETag. */
    revision: bigint("revision", { mode: "number" }).notNull(),
    /** The last runtime save or reset; null while only start-up wrote the row. */
    updated_at: at("updated_at"),
  },
  (t) => [
    primaryKey({ columns: [t.game_id, t.product_id] }),
    check("grade_ladders_source", sql`${t.source} IN ('CODE', 'RUNTIME', 'NONE')`),
    check("grade_ladders_grades", sql`jsonb_typeof(${t.grades}) = 'array'`),
    check("grade_ladders_revision", sql`${t.revision} >= 0`),
    check("grade_ladders_invalid", sql`NOT ${t.invalid} OR ${t.source} = 'RUNTIME'`),
  ],
);

/**
 * Grade ids a runtime save removed (ADR-0023 §4): never used again in that product. Ids of the code default are never
 * tombstoned.
 */
export const gradeTombstones = itemsSchema.table(
  "grade_tombstones",
  {
    game_id: text("game_id").notNull(),
    product_id: text("product_id").notNull(),
    grade_id: text("grade_id").notNull(),
    created_at: at("created_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.game_id, t.product_id, t.grade_id] }),
    foreignKey({
      columns: [t.game_id, t.product_id],
      foreignColumns: [gradeLadders.game_id, gradeLadders.product_id],
      name: "grade_tombstones_ladder",
    }).onDelete("cascade"),
  ],
);

/** 渲染记录随模型清除。封面采用同模型唯一的标记。 */
export const modelRenders = itemsSchema.table(
  "model_renders",
  {
    id: uuid("id").primaryKey(),
    model_id: uuid("model_id")
      .notNull()
      .references(() => items.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    recipe: jsonb("recipe").notNull(),
    model_sha256: text("model_sha256").notNull(),
    image_id: text("image_id").notNull(),
    content_sha256: text("content_sha256").notNull(),
    content_size_bytes: bytes("content_size_bytes").notNull(),
    is_cover: boolean("is_cover").notNull().default(false),
    created_at: at("created_at").notNull(),
  },
  (t) => [
    index("model_renders_model_created").on(t.model_id, t.created_at, t.id),
    index("model_renders_content").on(t.content_sha256),
    uniqueIndex("model_renders_cover").on(t.model_id).where(sql`${t.is_cover}`),
    check("model_renders_digest", sql`${t.content_sha256} ~ '^[a-f0-9]{64}$' AND ${t.model_sha256} ~ '^[a-f0-9]{64}$'`),
    check("model_renders_size", sql`${t.content_size_bytes} > 0`),
  ],
);
export const renderPresets = itemsSchema.table("render_presets", {
  game_id: text("game_id").primaryKey(),
  presets: jsonb("presets").notNull(),
  revision: integer("revision").notNull(),
});

// 音频工作台只维护编辑资料，明确引用表参与素材删除检查。
export const audioWorkspaces = itemsSchema.table("audio_workspaces", {
  game_id: text("game_id").primaryKey(),
  workspace: jsonb("workspace").notNull(),
  revision: integer("revision").notNull(),
});
export const audioWorkspaceItems = itemsSchema.table(
  "audio_workspace_items",
  {
    game_id: text("game_id")
      .notNull()
      .references(() => audioWorkspaces.game_id, { onDelete: "cascade" }),
    item_id: uuid("item_id").notNull(),
  },
  (t) => [primaryKey({ columns: [t.game_id, t.item_id] }), index("audio_workspace_items_item").on(t.item_id)],
);
