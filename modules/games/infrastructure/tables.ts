// The `games` schema (ADR-0012 §1, ADR-0043 §1): product registrations with the declaration in effect, the current plan
// of each game and the changes that took effect. A product that left the code stays registered (frozen, with its
// effective declaration) until a confirmed plan entry deletes it.
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

export const gamesSchema = pgSchema("games");

const at = (name: string) => timestamp(name, { withTimezone: true });

export const products = gamesSchema.table(
  "products",
  {
    game_id: text("game_id").notNull(),
    product_id: text("product_id").notNull(),
    /** The declaration in effect, normalised (the G2 representation without `pending`); changed only by a sync or a confirmed plan entry. */
    declaration: jsonb("declaration").notNull(),
    /** Its index in the game's declaration at the last sync that saw it. */
    position: integer("position").notNull(),
    registered_at: at("registered_at").notNull(),
    /** A plan entry waits for confirmation (ADR-0043 §4): no admission, import or placement; reads stay. */
    frozen: boolean("frozen").notNull().default(false),
    /** The frozen target of a pending rename: the old product's id. */
    renamed_from: text("renamed_from"),
  },
  (t) => [primaryKey({ columns: [t.game_id, t.product_id] })],
);

/** One row per game: the entries waiting for confirmation (ADR-0043 §1). */
export const productPlans = gamesSchema.table(
  "product_plans",
  {
    game_id: text("game_id").primaryKey(),
    /** `ProductPlanEntry[]`. */
    entries: jsonb("entries").notNull(),
    /** Digest of the game's products as the code declares them when the plan was computed. */
    code_digest: text("code_digest").notNull(),
    computed_at: at("computed_at").notNull(),
  },
  (t) => [check("product_plans_entries", sql`jsonb_typeof(${t.entries}) = 'array'`)],
);

/** Changes that took effect, newest last (ADR-0043 §1). */
export const productChanges = gamesSchema.table(
  "product_changes",
  {
    id: uuid("id").primaryKey(),
    game_id: text("game_id").notNull(),
    product_id: text("product_id").notNull(),
    category: text("category").notNull(),
    changes: jsonb("changes").notNull(),
    items_affected: integer("items_affected").notNull(),
    items_trashed: integer("items_trashed").notNull(),
    source: text("source").notNull(),
    job_id: uuid("job_id"),
    created_at: at("created_at").notNull(),
  },
  (t) => [
    check("product_changes_category", sql`${t.category} IN ('REGISTER', 'LOSSLESS', 'IMPACT', 'RENAME', 'DELETE')`),
    index("product_changes_product").on(t.game_id, t.product_id, t.created_at),
  ],
);
