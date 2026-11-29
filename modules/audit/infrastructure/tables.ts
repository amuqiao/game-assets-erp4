// `audit.settings` (ADR-0012 §1, ADR-0021 §4; agent 裁决，M5): one row per game that set a retention period. The
// `audit` schema is shared: `audit.records` belongs to the platform (append only), this table to modules/audit, which
// reads and writes records only through the platform's port and query functions.
import { sql } from "drizzle-orm";
import { check, integer, pgSchema, text, timestamp } from "drizzle-orm/pg-core";

const auditSchema = pgSchema("audit");

export const auditSettings = auditSchema.table(
  "settings",
  {
    game_id: text("game_id").primaryKey(),
    /** No row means records are kept for ever (`retention_days: null` in the API). */
    retention_days: integer("retention_days").notNull(),
    updated_at: timestamp("updated_at", { withTimezone: true }).notNull(),
  },
  (t) => [check("settings_retention_days", sql`${t.retention_days} BETWEEN 7 AND 3650`)],
);
