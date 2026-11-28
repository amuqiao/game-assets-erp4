// The audit schema, owned by the platform (ADR-0012, ADR-0021). Exposed to migrations through @erp4/platform/tables.
import { index, jsonb, pgSchema, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const auditSchema = pgSchema("audit");

/** One audited write: who (request, source, Job), on what object, which action, business-field snapshots. */
export const auditRecords = auditSchema.table(
  "records",
  {
    id: uuid("id").primaryKey(),
    /** Null for platform-level writes (start-up tasks, platform dev commands): `scope = PLATFORM`. */
    game_id: text("game_id"),
    request_id: text("request_id").notNull(),
    source: text("source").notNull(),
    job_id: uuid("job_id"),
    object_kind: text("object_kind").notNull(),
    object_id: text("object_id").notNull(),
    object_name: text("object_name").notNull(),
    action: text("action").notNull(),
    before: jsonb("before"),
    after: jsonb("after"),
    created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("records_game_created_idx").on(t.game_id, t.created_at),
    index("records_object_idx").on(t.object_kind, t.object_id),
    index("records_request_idx").on(t.request_id),
  ],
);
