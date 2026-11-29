// `audit.settings` (ADR-0021 §4): one row per game that set a retention period.
import type { Tx } from "@erp4/platform";
import { connOf } from "@erp4/platform/connection";
import { eq, sql } from "drizzle-orm";
import type { SettingsStore } from "../application/ports.ts";
import { auditSettings } from "./tables.ts";

const db = (tx: Tx) => connOf(tx).db;

export function settingsStore(): SettingsStore {
  return {
    async get(tx, gameId) {
      const [row] = await db(tx)
        .select({ retention_days: auditSettings.retention_days })
        .from(auditSettings)
        .where(eq(auditSettings.game_id, gameId));
      return row?.retention_days;
    },
    async put(tx, gameId, retentionDays, now) {
      await db(tx)
        .insert(auditSettings)
        .values({ game_id: gameId, retention_days: retentionDays, updated_at: now })
        .onConflictDoUpdate({
          target: auditSettings.game_id,
          set: { retention_days: retentionDays, updated_at: now },
        });
    },
    async remove(tx, gameId) {
      await db(tx).delete(auditSettings).where(eq(auditSettings.game_id, gameId));
    },
    async lockForWrite(tx, gameId) {
      await db(tx).execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`audit.settings:${gameId}`}))`);
    },
  };
}
