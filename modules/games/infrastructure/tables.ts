// The `games` schema (ADR-0012 §1): product registrations synced from the code at start-up. A product that left the
// code stays here with `deactivated_at` and the last declaration it had, so its items can still be shown (ADR-0023 §2).
import { integer, jsonb, pgSchema, primaryKey, text, timestamp } from "drizzle-orm/pg-core";

export const gamesSchema = pgSchema("games");

const at = (name: string) => timestamp(name, { withTimezone: true });

export const products = gamesSchema.table(
  "products",
  {
    game_id: text("game_id").notNull(),
    product_id: text("product_id").notNull(),
    /** The product as G2 publishes it (without `deactivated_at`), refreshed by every sync while it is declared. */
    declaration: jsonb("declaration").notNull(),
    /** Its index in the game's declaration at the last sync that saw it. */
    position: integer("position").notNull(),
    registered_at: at("registered_at").notNull(),
    deactivated_at: at("deactivated_at"),
  },
  (t) => [primaryKey({ columns: [t.game_id, t.product_id] })],
);
