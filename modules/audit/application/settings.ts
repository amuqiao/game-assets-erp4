// U3 / U4 (ADR-0021 §4): each game's retention period. No row keeps records for ever (`retention_days: null`); a PUT
// replaces it as a whole, last write wins (no ETag, ADR-0040 U4), audited as AUDIT_SETTINGS_UPDATE.
import type { Audit, Tx } from "@erp4/platform";
import type { SettingsStore } from "./ports.ts";

export interface SettingsDeps {
  readonly settings: SettingsStore;
  readonly audit: Audit;
  readonly now: () => Date;
}

export interface SettingsView {
  readonly retention_days: number | null;
}

export async function readSettings(tx: Tx, deps: SettingsDeps, gameId: string): Promise<SettingsView> {
  return { retention_days: (await deps.settings.get(tx, gameId)) ?? null };
}

export async function replaceSettings(
  tx: Tx,
  deps: SettingsDeps,
  gameId: string,
  body: SettingsView,
): Promise<SettingsView> {
  await deps.settings.lockForWrite(tx, gameId);
  const before = (await deps.settings.get(tx, gameId)) ?? null;
  if (body.retention_days === null) await deps.settings.remove(tx, gameId);
  else await deps.settings.put(tx, gameId, body.retention_days, deps.now());
  await deps.audit.record(tx, {
    object: { kind: "AUDIT_SETTINGS", id: gameId, name: "操作记录设置" },
    action: "AUDIT_SETTINGS_UPDATE",
    before: { retention_days: before },
    after: { retention_days: body.retention_days },
  });
  return { retention_days: body.retention_days };
}
