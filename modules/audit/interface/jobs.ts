// The retention clean-up (ADR-0021 §4; agent 裁决，M5): an INTERNAL leaf on the engine's default queue, run once a day
// for every game by a system schedule (scope GAME: one schedule row per game; the schedules module syncs it at start-up,
// roadmap M5 step 3). Each batch is its own transaction; a re-run (crash recovery, retry) only finds what is left. The
// cutoff is taken from the Job's acceptance time, so a retry deletes no more than the first run would have.
import { DEFAULT_QUEUE, defineJob } from "@erp4/jobs";
import type { Database, ModuleSchedule } from "@erp4/platform";
import { z } from "zod";
import type { SettingsStore } from "../application/ports.ts";
import { purgeExpiredBatch, retentionCutoff } from "../application/retention.ts";

export const AUDIT_RETENTION_JOB_TYPE = "audit.purge_expired";

export const RetentionResult = z.strictObject({
  /** Null: the game keeps its records for ever (nothing was deleted). */
  retention_days: z.int32().nullable(),
  cutoff: z.iso.datetime().nullable(),
  deleted: z.int().min(0),
});

export interface RetentionJobDeps {
  readonly database: Pick<Database, "transaction">;
  readonly settings: SettingsStore;
  /** Records deleted per transaction. */
  readonly batch_size: number;
}

export function auditJobTypes(deps: RetentionJobDeps) {
  const purge = defineJob({
    type: AUDIT_RETENTION_JOB_TYPE,
    title: "清理过期操作记录",
    description: "按本游戏的保留期分批删除过期的操作记录（平台记录不删）",
    visibility: "INTERNAL",
    kind: "PLAIN",
    execution: "LEAF",
    params: z.strictObject({}),
    result: RetentionResult,
    errors: [],
    queue: DEFAULT_QUEUE.name,
    execute: async (ctx) => {
      if (ctx.game_id === null) throw new Error(`${AUDIT_RETENTION_JOB_TYPE} runs per game, not at platform level`);
      const gameId = ctx.game_id;
      const expiry = await deps.database.transaction((tx) => retentionCutoff(tx, deps.settings, gameId, ctx.now()));
      if (expiry === null) return { retention_days: null, cutoff: null, deleted: 0 };
      let deleted = 0;
      for (;;) {
        const n = await deps.database.transaction((tx) =>
          purgeExpiredBatch(tx, gameId, expiry.cutoff, deps.batch_size),
        );
        deleted += n;
        if (n < deps.batch_size) break;
      }
      ctx.log.info({ event: "audit.retention", game_id: gameId, deleted }, "expired audit records deleted");
      return { retention_days: expiry.retention_days, cutoff: expiry.cutoff.toISOString(), deleted };
    },
  });
  return { types: [purge] };
}

/** Every game, every day at 03:30 UTC (ADR-0021 §4; A1–A8: maintenance Jobs daily). */
export const AUDIT_RETENTION_SCHEDULE: ModuleSchedule = {
  key: "purge_expired",
  name: "清理过期操作记录",
  scope: "GAME",
  cron: "30 3 * * *",
  timezone: "UTC",
  job: { type: AUDIT_RETENTION_JOB_TYPE, params: {} },
};
