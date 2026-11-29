// The start-up sync of system schedules (ADR-0017 §1 「系统定时同步」): only the api process's start-up task runs it.
// Identity is (game, owner, key), the platform-level ones with no game. Declared rows are written or updated (name,
// rule, Job); a paused one stays paused, and an unchanged rule keeps its `next_run_at` (a restart neither skips nor
// repeats a ring); a changed rule of an ACTIVE row rings next from now, and a changed rule or Job restarts
// `counted_from` like a user edit. Rows whose declaration is gone are deleted. No audit: the code changed, nobody acted.
import { isDeepStrictEqual } from "node:util";
import type { Tx } from "@erp4/platform";
import type { SystemSyncReport } from "../contract/index.ts";
import { nextDue, type RuleValue } from "../domain/rule.ts";
import type { SchedulesDeps } from "./deps.ts";
import type { ScheduleChange, ScheduleRecord, SystemScheduleRow } from "./ports.ts";

const identity = (row: { game_id: string | null; owner: string | null; key: string | null }) =>
  `${row.game_id ?? ""}/${row.owner ?? ""}/${row.key ?? ""}`;

const sameRule = (a: RuleValue, b: RuleValue) =>
  a.kind === "RECURRING" && b.kind === "RECURRING" && a.cron === b.cron && a.timezone === b.timezone;

export async function syncSystemSchedules(
  tx: Tx,
  deps: Pick<SchedulesDeps, "store" | "newId">,
  declared: readonly SystemScheduleRow[],
  now: Date,
): Promise<SystemSyncReport> {
  const wanted = new Map(declared.map((row) => [identity(row), row]));
  if (wanted.size !== declared.length) throw new Error("System schedules declare the same (game, owner, key) twice");
  const existing = new Map((await deps.store.lockSystem(tx)).map((row) => [identity(row), row]));
  const created: string[] = [];
  const updated: string[] = [];
  const removed: string[] = [];
  for (const [id, row] of [...wanted].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const rule: RuleValue = { kind: "RECURRING", cron: row.cron, timezone: row.timezone };
    const current = existing.get(id);
    if (current === undefined) {
      const record: ScheduleRecord = {
        id: deps.newId(),
        game_id: row.game_id,
        origin: "SYSTEM",
        owner: row.owner,
        key: row.key,
        name: row.name,
        rule,
        job: row.job,
        condition: null,
        state: "ACTIVE",
        pause_reason: null,
        pause_detail: null,
        next_run_at: nextDue(rule, now),
        counted_from: now,
        last_round_at: null,
        last_success_at: null,
        last_job_id: null,
        created_at: now,
        updated_at: now,
      };
      if (await deps.store.insertSystem(tx, record)) created.push(id);
      continue;
    }
    const ruleChanged = !sameRule(current.rule, rule);
    const jobChanged = current.job.type !== row.job.type || !isDeepStrictEqual(current.job.params, row.job.params);
    if (!ruleChanged && !jobChanged && current.name === row.name) continue;
    const change: ScheduleChange = {
      name: row.name,
      rule,
      job: row.job,
      ...(ruleChanged && current.state === "ACTIVE" ? { next_run_at: nextDue(rule, now) } : {}),
      ...(ruleChanged || jobChanged ? { counted_from: now } : {}),
      updated_at: now,
    };
    await deps.store.update(tx, current.id, change);
    updated.push(id);
  }
  for (const [id, row] of existing) {
    if (wanted.has(id)) continue;
    await deps.store.remove(tx, row.id);
    removed.push(id);
  }
  return { created, updated, removed };
}
