// What the product lifecycle asks of schedules (ADR-0043 §5): a deleted product pauses the schedules that depend on it
// (the user deletes them), a renamed product's id is followed in their stock conditions. Each schedule is locked and
// audited like any other write to it.
import type { Tx } from "@erp4/platform";
import { auditFields, type SchedulesDeps, scheduleRef } from "./deps.ts";
import type { ScheduleRecord } from "./ports.ts";

type Deps = Pick<SchedulesDeps, "store" | "audit" | "now">;

async function lockedAmong(
  tx: Tx,
  deps: Deps,
  gameId: string,
  matches: (schedule: ScheduleRecord) => boolean,
): Promise<ScheduleRecord[]> {
  const found = (await deps.store.ofGame(tx, gameId)).filter(matches);
  const locked: ScheduleRecord[] = [];
  for (const schedule of found) {
    // Re-read under the lock: the scan may have moved it since.
    const current = await deps.store.lock(tx, gameId, schedule.id);
    if (current !== undefined && matches(current)) locked.push(current);
  }
  return locked;
}

export async function pauseForProduct(
  tx: Tx,
  deps: Deps,
  gameId: string,
  product: { readonly id: string; readonly job_types: readonly string[] },
): Promise<string[]> {
  const bound = new Set(product.job_types);
  const depends = (s: ScheduleRecord) =>
    s.state === "ACTIVE" && (s.condition?.product_id === product.id || bound.has(s.job.type));
  const paused: string[] = [];
  for (const schedule of await lockedAmong(tx, deps, gameId, depends)) {
    const next = await deps.store.update(tx, schedule.id, {
      state: "PAUSED",
      pause_reason: "DEFINITION_INVALID",
      pause_detail: `产品 ${product.id} 已删除`,
      next_run_at: null,
      updated_at: deps.now(),
    });
    await deps.audit.record(tx, {
      object: scheduleRef(next),
      action: "SCHEDULE_PAUSE",
      before: auditFields(schedule),
      after: auditFields(next),
    });
    paused.push(schedule.id);
  }
  return paused;
}

export async function renameProduct(
  tx: Tx,
  deps: Deps,
  gameId: string,
  rename: { readonly from: string; readonly to: string },
): Promise<string[]> {
  const renamed: string[] = [];
  for (const schedule of await lockedAmong(tx, deps, gameId, (s) => s.condition?.product_id === rename.from)) {
    if (schedule.condition === null) continue;
    const next = await deps.store.update(tx, schedule.id, {
      condition: { ...schedule.condition, product_id: rename.to },
      updated_at: deps.now(),
    });
    await deps.audit.record(tx, {
      object: scheduleRef(next),
      action: "SCHEDULE_UPDATE",
      before: auditFields(schedule),
      after: auditFields(next),
    });
    renamed.push(schedule.id);
  }
  return renamed;
}
