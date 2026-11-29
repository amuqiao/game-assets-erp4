// The retention clean-up (ADR-0021 §4; agent 裁决，M5): a game's records older than its retention period go in
// batches, oldest first; the Job runs each batch in its own transaction. Without a setting row nothing expires (kept
// for ever); platform records (no game) are never touched — the platform's delete function needs a game id.
import { deleteAuditRecordsBefore, type Tx } from "@erp4/platform";
import type { SettingsStore } from "./ports.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Records that occurred before this time have expired at `now`; null when the game keeps them for ever. */
export async function retentionCutoff(
  tx: Tx,
  settings: SettingsStore,
  gameId: string,
  now: Date,
): Promise<{ readonly retention_days: number; readonly cutoff: Date } | null> {
  const retention = await settings.get(tx, gameId);
  return retention === undefined
    ? null
    : { retention_days: retention, cutoff: new Date(now.getTime() - retention * DAY_MS) };
}

/** Deletes one batch of the game's expired records; returns how many went (fewer than `size`: none left). */
export function purgeExpiredBatch(tx: Tx, gameId: string, cutoff: Date, size: number): Promise<number> {
  return deleteAuditRecordsBefore(tx, gameId, cutoff, size);
}
