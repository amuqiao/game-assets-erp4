// The audit module (ADR-0012 §1, ADR-0021; agent 裁决，M5): U1–U4 over the platform's `audit.records`, the retention
// settings (`audit.settings`), the retention clean-up Job type and its per-game system schedule (why `jobs` is a
// dependency: `packages/platform` cannot depend on the engine).
import { type Audit, type Database, defineModule, type FrozenRegistry } from "@erp4/platform";
import type { ExportDeps } from "./application/export.ts";
import type { SettingsDeps } from "./application/settings.ts";
import { AUDIT_ERRORS } from "./contract/errors.ts";
import { AUDIT_MODULE_ID } from "./contract/index.ts";
import { auditGameData } from "./infrastructure/game-data.ts";
import { settingsStore } from "./infrastructure/settings-store.ts";
import { exportSnapshot } from "./infrastructure/snapshot.ts";
import { AUDIT_RETENTION_SCHEDULE, auditJobTypes } from "./interface/jobs.ts";
import { auditRoutes } from "./interface/routes.ts";

export { AUDIT_RETENTION_JOB_TYPE, AUDIT_RETENTION_SCHEDULE } from "./interface/jobs.ts";

/** Most records one export may hold (ADR-0021 §3: bounded, refused over it with AUDIT_EXPORT_TOO_LARGE). */
export const AUDIT_EXPORT_MAX_RECORDS = 100_000;

export interface AuditPartsOptions {
  readonly registry: Pick<FrozenRegistry, "game">;
  readonly database: Pick<Database, "transaction">;
  readonly audit: Audit;
  readonly now?: () => Date;
  /** Tests only: a smaller bound and batches. */
  readonly export?: Partial<Pick<ExportDeps, "max_records" | "batch_size" | "limits">>;
  /** Tests only: records deleted per transaction by the clean-up. */
  readonly retentionBatchSize?: number;
}

/** The wired parts: routes, the Job type and the system schedule (tests use the same). */
export function auditParts(options: AuditPartsOptions) {
  const settings = settingsStore();
  const settingsDeps: SettingsDeps = { settings, audit: options.audit, now: options.now ?? (() => new Date()) };
  const exportDeps: ExportDeps = {
    snapshot: exportSnapshot(),
    max_records: options.export?.max_records ?? AUDIT_EXPORT_MAX_RECORDS,
    batch_size: options.export?.batch_size ?? 1000,
    limits: options.export?.limits ?? { statement_timeout_ms: 30_000, idle_timeout_ms: 60_000 },
  };
  const routes = auditRoutes({
    registry: options.registry,
    database: options.database,
    settings: settingsDeps,
    export: exportDeps,
  });
  const jobs = auditJobTypes({
    database: options.database,
    settings,
    batch_size: options.retentionBatchSize ?? 1000,
  });
  return { routes, jobs: jobs.types, schedules: [AUDIT_RETENTION_SCHEDULE] };
}

export const auditModule = defineModule({
  name: AUDIT_MODULE_ID,
  depends: ["jobs"],
  errors: AUDIT_ERRORS,
  build: (ctx) => ({
    ...auditParts({ registry: ctx.registry, database: ctx.platform.database, audit: ctx.platform.audit }),
    gameData: [auditGameData()],
  }),
});
