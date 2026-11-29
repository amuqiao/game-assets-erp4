// The `play` schema (ADR-0012 §1, ADR-0029 §3; columns in the module README). `item_id` and `game_id` are plain ids of
// other modules (no foreign keys): a share never blocks deleting its item. The token is never stored, only its SHA-256.
import { sql } from "drizzle-orm";
import { check, index, pgSchema, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";

export const playSchema = pgSchema("play");

const at = (name: string) => timestamp(name, { withTimezone: true });

export const shares = playSchema.table(
  "shares",
  {
    /** UUIDv7; also the token's first part, which locates the row. */
    id: uuid("id").primaryKey(),
    game_id: text("game_id").notNull(),
    item_id: uuid("item_id").notNull(),
    player_id: text("player_id").notNull(),
    purpose: text("purpose").notNull(),
    /** SHA-256 of the whole token, hex. */
    token_hash: text("token_hash").notNull(),
    created_at: at("created_at").notNull(),
    expires_at: at("expires_at").notNull(),
    revoked_at: at("revoked_at"),
  },
  (t) => [
    unique("shares_token_hash").on(t.token_hash),
    check("shares_purpose", sql`${t.purpose} IN ('PLAY', 'PREVIEW')`),
    check("shares_token_hash_hex", sql`${t.token_hash} ~ '^[0-9a-f]{64}$'`),
    check("shares_expiry", sql`${t.expires_at} > ${t.created_at}`),
    check("shares_revoked", sql`${t.revoked_at} IS NULL OR ${t.revoked_at} >= ${t.created_at}`),
    index("shares_game_purpose_created_idx").on(t.game_id, t.purpose, t.created_at),
    index("shares_item_idx").on(t.game_id, t.item_id),
  ],
);
