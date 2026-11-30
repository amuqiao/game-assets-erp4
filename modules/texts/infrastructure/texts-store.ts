// The texts settings store over schema `texts` (ADR-0019 §12). SQL lives here only.
import type { Tx } from "@erp4/platform";
import { connOf } from "@erp4/platform/connection";
import { sql } from "drizzle-orm";
import type { SettingsRecord, SettingsStore } from "../application/ports.ts";

type SettingsRow = Omit<SettingsRecord, "revision"> & { revision: string | number };

const settingsOf = (row: SettingsRow): SettingsRecord => ({ ...row, revision: Number(row.revision) });

export function settingsStore(): SettingsStore {
  const read = async (tx: Tx, gameId: string, lock: boolean) =>
    (
      (
        await connOf(tx).db.execute(
          sql`SELECT game_id, provider, default_model, revision FROM texts.settings WHERE game_id = ${gameId}
              ${lock ? sql`FOR UPDATE` : sql``}`,
        )
      ).rows as SettingsRow[]
    ).map(settingsOf)[0];
  return {
    get: (tx, gameId) => read(tx, gameId, false),
    async lockForWrite(tx, gameId) {
      // The first save has no row to lock: a transaction-scoped advisory lock serialises it with any other writer.
      await connOf(tx).db.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`texts.settings:${gameId}`}))`);
      return read(tx, gameId, true);
    },
    async save(tx, record, now) {
      await connOf(tx).db.execute(
        sql`INSERT INTO texts.settings (game_id, provider, default_model, revision, updated_at)
            VALUES (${record.game_id}, ${record.provider}, ${record.default_model}, ${record.revision},
              ${now.toISOString()}::timestamptz)
            ON CONFLICT (game_id) DO UPDATE SET provider = EXCLUDED.provider,
              default_model = EXCLUDED.default_model, revision = EXCLUDED.revision, updated_at = EXCLUDED.updated_at`,
      );
    },
  };
}
