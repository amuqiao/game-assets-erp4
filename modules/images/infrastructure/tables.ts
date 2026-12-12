// The `images` schema (ADR-0012 §1, ADR-0019 §3–§5, ADR-0018 §4; columns in the module README). `job_id`,
// `root_job_id` and `game_id` are plain ids of other modules (no foreign keys); `evidence → calls` is a same-module
// foreign key, one evidence row per call at most.
import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

export const imagesSchema = pgSchema("images");

const at = (name: string) => timestamp(name, { withTimezone: true });

/** The ledger states (ADR-0019 §3); UNKNOWN (spending unknown) and RECORDED are final. */
export const CALL_STATES = ["OPENED", "SENDING", "RECEIVED", "RECORDED", "REJECTED", "UNKNOWN"] as const;

/** The buy-once ledger: one row per call of a Job (`seq` from 0), kept across attempts. */
export const calls = imagesSchema.table(
  "calls",
  {
    job_id: uuid("job_id").notNull(),
    seq: integer("seq").notNull(),
    game_id: text("game_id").notNull(),
    root_job_id: uuid("root_job_id").notNull(),
    state: text("state").notNull(),
    /** Frozen when the row is opened (from the root's basis). */
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    /** The attempt that decided to send, and the worker process that sent (`boot_id`, ADR-0019 §3). */
    sent_by_attempt: integer("sent_by_attempt"),
    sender_boot_id: uuid("sender_boot_id"),
    /** The provider's usage and the cost computed from the static price table, recorded on receipt. */
    usage: jsonb("usage"),
    cost: jsonb("cost"),
    /** sha256 of the received image (hex); set on receipt, before the objects are written. */
    sha256: text("sha256"),
    /** Object keys of the image and of the provider's raw response. */
    image_key: text("image_key"),
    response_key: text("response_key"),
    created_at: at("created_at").notNull(),
    updated_at: at("updated_at").notNull(),
    expires_at: at("expires_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.job_id, t.seq], name: "calls_pkey" }),
    check("calls_state", sql`${t.state} IN ('OPENED', 'SENDING', 'RECEIVED', 'RECORDED', 'REJECTED', 'UNKNOWN')`),
    check("calls_seq", sql`${t.seq} >= 0`),
    check("calls_sent_by_attempt", sql`${t.sent_by_attempt} >= 1`),
    // Every state past OPENED was decided by a sender.
    check(
      "calls_sender",
      sql`${t.state} = 'OPENED' OR (${t.sent_by_attempt} IS NOT NULL AND ${t.sender_boot_id} IS NOT NULL)`,
    ),
    // An image was received (and its cost recorded) before the row reaches RECEIVED.
    check(
      "calls_received",
      sql`${t.state} NOT IN ('RECEIVED', 'RECORDED') OR (${t.sha256} IS NOT NULL AND ${t.cost} IS NOT NULL)`,
    ),
    check("calls_sha256", sql`${t.sha256} IS NULL OR ${t.sha256} ~ '^[0-9a-f]{64}$'`),
    // The breaker reads only these (ADR-0019 §4).
    index("calls_root_inflight_idx").on(t.root_job_id).where(sql`${t.state} IN ('SENDING', 'UNKNOWN')`),
    // The cleanup reads only rows that never reached RECORDED (ADR-0018 §4).
    index("calls_expires_idx").on(t.expires_at).where(sql`${t.state} <> 'RECORDED'`),
  ],
);

/** Evidence of a bought image (ADR-0019 §5): created when its call reaches RECEIVED, kept 7 days. */
export const evidence = imagesSchema.table(
  "evidence",
  {
    id: uuid("id").primaryKey(),
    game_id: text("game_id").notNull(),
    job_id: uuid("job_id").notNull(),
    seq: integer("seq").notNull(),
    root_job_id: uuid("root_job_id").notNull(),
    media_type: text("media_type").notNull(),
    size_bytes: bigint("size_bytes", { mode: "number" }).notNull(),
    sha256: text("sha256").notNull(),
    /** `evidence/<game_id>/<id>` (ADR-0018 §1). */
    object_key: text("object_key").notNull(),
    /** The references the image was made after: `[{ item_id, sha256 }]` in request order (ADR-0042 §6). */
    references: jsonb("references").notNull().default(sql`'[]'::jsonb`),
    created_at: at("created_at").notNull(),
    expires_at: at("expires_at").notNull(),
  },
  (t) => [
    unique("evidence_call").on(t.job_id, t.seq),
    foreignKey({ name: "evidence_call_fk", columns: [t.job_id, t.seq], foreignColumns: [calls.job_id, calls.seq] }),
    check("evidence_size", sql`${t.size_bytes} >= 0`),
    check("evidence_sha256", sql`${t.sha256} ~ '^[0-9a-f]{64}$'`),
    check("evidence_expiry", sql`${t.expires_at} > ${t.created_at}`),
    index("evidence_game_created_idx").on(t.game_id, t.created_at),
    index("evidence_root_idx").on(t.root_job_id),
    index("evidence_expires_idx").on(t.expires_at),
  ],
);

/** Each game's provider setting (ADR-0019 §2): no row until it is first set (revision 0 in the contract). */
export const settings = imagesSchema.table(
  "settings",
  {
    game_id: text("game_id").primaryKey(),
    provider: text("provider").notNull(),
    default_model: text("default_model").notNull(),
    /** +1 on every save; the `ETag`. */
    revision: bigint("revision", { mode: "number" }).notNull(),
    updated_at: at("updated_at").notNull(),
  },
  (t) => [
    check("settings_provider", sql`${t.provider} IN ('OPENAI', 'FAKE')`),
    check("settings_revision", sql`${t.revision} >= 1`),
  ],
);

/**
 * Pins of evidence by items whose report references it (ADR-0018 §4, user 2026-12-06): pinned evidence never expires;
 * an item's permanent removal deletes its pins. `item_id` is a plain id of the items module (no foreign key).
 */
export const evidencePins = imagesSchema.table(
  "evidence_pins",
  {
    evidence_id: uuid("evidence_id").notNull(),
    item_id: uuid("item_id").notNull(),
  },
  (t) => [
    primaryKey({ name: "evidence_pins_pk", columns: [t.evidence_id, t.item_id] }),
    foreignKey({ name: "evidence_pins_evidence_fk", columns: [t.evidence_id], foreignColumns: [evidence.id] }),
    index("evidence_pins_item_idx").on(t.item_id),
  ],
);
