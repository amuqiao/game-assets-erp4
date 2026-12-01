// The `texts` schema (ADR-0019 §12): each game's text provider setting, the module's only table. `game_id` is a plain
// id of the games module (no foreign key).
import { sql } from "drizzle-orm";
import { bigint, check, pgSchema, text, timestamp } from "drizzle-orm/pg-core";

export const textsSchema = pgSchema("texts");

/** Each game's provider setting: no row until it is first set (revision 0 in the contract). */
export const settings = textsSchema.table(
  "settings",
  {
    game_id: text("game_id").primaryKey(),
    provider: text("provider").notNull(),
    default_model: text("default_model").notNull(),
    /** +1 on every save; the `ETag`. */
    revision: bigint("revision", { mode: "number" }).notNull(),
    updated_at: timestamp("updated_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    check("settings_provider", sql`${t.provider} IN ('OPENAI', 'FAKE')`),
    check("settings_revision", sql`${t.revision} >= 1`),
  ],
);
