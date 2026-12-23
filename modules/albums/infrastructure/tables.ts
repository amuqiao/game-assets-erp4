// The `albums` schema (ADR-0012 §1, ADR-0026 §1–§2; columns in the module README). `product_id` and `item_id` are
// plain ids of other modules (no foreign keys). `slots.position` and `cells.ordinal` are internal sort keys, never in
// a contract and not unique: the repository rewrites them under the album row lock.
//
// Not expressible here (drizzle-kit 0.31 has no deferrable unique constraints), so written by hand in migration
// 0007_albums_cells_deferrable: `cells_album_item UNIQUE (album_id, item_id) DEFERRABLE INITIALLY IMMEDIATE` — one item
// takes at most one cell per album; `:set-cells` and `:apply-plan` defer it inside their transaction so swaps pass.
import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgSchema,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

export const albumsSchema = pgSchema("albums");

const at = (name: string) => timestamp(name, { withTimezone: true });

export const albums = albumsSchema.table(
  "albums",
  {
    id: uuid("id").primaryKey(),
    game_id: text("game_id").notNull(),
    name: text("name").notNull(),
    state: text("state").notNull(),
    /** +1 on rename, structure change, publish, withdraw, delete, restore and plan application; not on placements. */
    content_version: bigint("content_version", { mode: "number" }).notNull().default(0),
    revision: bigint("revision", { mode: "number" }).notNull().default(0),
    published_at: at("published_at"),
    created_at: at("created_at").notNull(),
    /** Every write, placements included (the list's `updated_at`). */
    updated_at: at("updated_at").notNull(),
    deleted_at: at("deleted_at"),
    deletion_generation: integer("deletion_generation").notNull().default(0),
    /** The delivery exporter's format (`zip` is the platform's), fixed at creation (ADR-0042 §9). */
    exporter: text("exporter").notNull(),
    /** The slot manifest the album is bound to: its pack key and the digest ERP4 computed at the last application. */
    manifest_pack: text("manifest_pack"),
    manifest_digest: text("manifest_digest"),
    contract_digest: text("contract_digest"),
  },
  (t) => [
    check("albums_state", sql`${t.state} IN ('DRAFT', 'PUBLISHED')`),
    check("albums_manifest_pair", sql`(${t.manifest_pack} IS NULL) = (${t.manifest_digest} IS NULL)`),
    // One album per pack of a game over the whole table, deleted albums included (ADR-0042 §10).
    unique("albums_game_pack").on(t.game_id, t.manifest_pack),
    check("albums_revision", sql`${t.revision} >= 0`),
    index("albums_game_updated_idx").on(t.game_id, t.updated_at),
  ],
);

// 正式发布记录：保护所引用的件，独立于草稿的删除、还原和清理。撤回删除该修订的记录。
export const releases = albumsSchema.table(
  "releases",
  {
    album_id: uuid("album_id").notNull(),
    game_id: text("game_id").notNull(),
    album_name: text("album_name").notNull(),
    revision: bigint("revision", { mode: "number" }).notNull(),
    review_digest: text("review_digest").notNull(),
    rule_version: text("rule_version").notNull(),
    archives: jsonb("archives").notNull(),
    item_ids: uuid("item_ids").array().notNull(),
    published_at: at("published_at").notNull(),
  },
  (t) => [unique("release_revision").on(t.album_id, t.revision), index("release_items_idx").using("gin", t.item_ids)],
);

/**
 * 归档对象台账（ADR-0026「正式发布与撤回」，顺序同 ADR-0018 §1）。`unreferenced_since` 为空表示有修订引用；
 * 不为空表示自该时刻起无引用，满期后由 `albums.reclaim_archives` 删除对象与行。
 */
export const archives = albumsSchema.table(
  "archives",
  {
    sha256: text("sha256").primaryKey(),
    size_bytes: bigint("size_bytes", { mode: "number" }).notNull(),
    unreferenced_since: at("unreferenced_since"),
  },
  (t) => [
    check("archives_sha256", sql`${t.sha256} ~ '^[0-9a-f]{64}$'`),
    check("archives_size", sql`${t.size_bytes} >= 0`),
    index("archives_unreferenced").on(t.unreferenced_since).where(sql`${t.unreferenced_since} IS NOT NULL`),
  ],
);

export const slots = albumsSchema.table(
  "slots",
  {
    id: uuid("id").primaryKey(),
    album_id: uuid("album_id")
      .notNull()
      .references(() => albums.id),
    name: text("name").notNull(),
    /** Internal sort key (the contract's position is the order). */
    position: integer("position").notNull(),
    /** The delivery spec a slot manifest gave (only A20 writes it); the conditions are computed from it, never stored. */
    spec: jsonb("spec"),
    /** `STALE`: the manifest no longer lists the slot (kept with its cells until removed, ADR-0042 §10). */
    state: text("state").notNull().default("ACTIVE"),
    title: text("title"),
    brief: text("brief"),
    /** Which object of the game the slot's item is for (ADR-0044 §4): a manifest says it, else it is the slot's name. */
    target: text("target").notNull(),
    /** The part name of a multi-file assembly, or null. The match name of allocation is `<target>.<part>`, else `target`. */
    part: text("part"),
    /** The rotation number within `(target, part)`, from 1. */
    variant: integer("variant").notNull().default(1),
  },
  (t) => [
    check("slots_state", sql`${t.state} IN ('ACTIVE', 'STALE')`),
    check("slots_variant", sql`${t.variant} >= 1`),
    // Target of the cells' composite foreign key: a cell's `album_id` is its slot's.
    unique("slots_id_album").on(t.id, t.album_id),
    check("slots_position", sql`${t.position} >= 0`),
    index("slots_album_position_idx").on(t.album_id, t.position),
  ],
);

export const cells = albumsSchema.table(
  "cells",
  {
    id: uuid("id").primaryKey(),
    /** Redundant with the slot's, kept consistent by the composite foreign key; never in a contract. */
    album_id: uuid("album_id").notNull(),
    slot_id: uuid("slot_id").notNull(),
    product_id: text("product_id").notNull(),
    item_id: uuid("item_id"),
    /** Internal sort key within (slot, product). */
    ordinal: integer("ordinal").notNull(),
  },
  (t) => [
    foreignKey({
      name: "cells_slot_album_fk",
      columns: [t.slot_id, t.album_id],
      foreignColumns: [slots.id, slots.album_id],
    }),
    check("cells_ordinal", sql`${t.ordinal} >= 0`),
    index("cells_slot_idx").on(t.slot_id, t.product_id, t.ordinal),
    // Placements of an item (A18) and the reference checker of M5.
    index("cells_item_idx").on(t.item_id).where(sql`${t.item_id} IS NOT NULL`),
  ],
);
