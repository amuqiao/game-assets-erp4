// Schedule fixtures for 新建生产's 执行方式 (ADR-0037 §1): a created schedule as S3 answers it. Checked against the
// contract with `satisfies`.
import type { components } from "@erp4/api-types";

type Schemas = components["schemas"];

export const scheduleId = (n: number) => `01a22560-0000-7000-8000-${String(n).padStart(12, "0")}`;

/** What S3 answers for `input`: the schedule with the server's next due time. */
export const createdSchedule = (input: Schemas["ScheduleInput"], nextRunAt: string): Schemas["Schedule"] =>
  ({
    id: scheduleId(1),
    name: input.name,
    origin: "USER",
    rule: input.rule,
    job: input.job,
    condition: input.condition ?? null,
    state: "ACTIVE",
    pause_reason: null,
    next_run_at: nextRunAt,
    consecutive_failures: 0,
    last_run: null,
    health: null,
    created_at: "2026-11-29T08:00:00.000Z",
    updated_at: "2026-11-29T08:00:00.000Z",
    actions: {
      edit: { allowed: true },
      pause: { allowed: true },
      resume: { allowed: false, reason: "未暂停" },
      trigger: { allowed: true },
      delete: { allowed: true },
    },
  }) satisfies Schemas["Schedule"];
