// Schedule and recycle-bin fixtures (ADR-0037 §1): card-lab's schedules in every state the page shows — a daily user
// schedule with a stock condition, a paused one, a finished one-off one (DONE) and an overdue system schedule — their
// rings, a created schedule as S3 answers it, and deleted items and albums. Checked against the contract with `satisfies`. Shared by the jsdom tests (msw)
// and the Playwright layout checks.
import type { components } from "@erp4/api-types";
import { ALBUM_ID } from "./album-fixtures.ts";
import { page } from "./fixtures.ts";
import { itemId } from "./item-fixtures.ts";
import { job } from "./job-fixtures.ts";

type Schemas = components["schemas"];
type Schedule = Schemas["Schedule"];

/** UUID-shaped schedule ids. */
export const scheduleId = (n: number) => `01a22550-0000-7000-8000-${String(n).padStart(12, "0")}`;

const ALLOWED = { allowed: true } as const;
const NOT_PAUSED = { allowed: false, reason_code: "SCHEDULE_NOT_PAUSED", reason: "定时没有暂停" } as const;
const SYSTEM_READONLY = { allowed: false, reason_code: "SCHEDULE_SYSTEM_READONLY", reason: "系统定时只读" } as const;
const FINISHED = { allowed: false, reason_code: "SCHEDULE_FINISHED", reason: "定时已结束" } as const;

const summary = (n: number, state: Schemas["JobState"] = "SUCCEEDED"): Schemas["JobSummary"] => {
  const { id, type, created_at, finished_at } = job(n);
  return { id, type, state, created_at, finished_at, failure: null };
};

export const schedule = (n: number, extra: Partial<Schedule> = {}): Schedule => ({
  id: scheduleId(n),
  name: `定时 ${n}`,
  origin: "USER",
  rule: { kind: "RECURRING", cron: "0 9 * * *", timezone: "Asia/Shanghai" },
  job: { type: "card_lab.card_draw", params: { seed: n, count: 3 } },
  condition: null,
  state: "ACTIVE",
  pause_reason: null,
  next_run_at: "2026-11-30T01:00:00.000Z",
  consecutive_failures: 0,
  last_run: { outcome: "SUBMITTED", at: "2026-11-29T01:00:00.000Z", job: summary(80) },
  health: null,
  created_at: "2026-11-20T01:00:00.000Z",
  updated_at: "2026-11-20T01:00:00.000Z",
  actions: { edit: ALLOWED, pause: ALLOWED, resume: NOT_PAUSED, trigger: ALLOWED, delete: ALLOWED },
  ...extra,
});

export const DAILY = schedule(1, {
  name: "每日补卡",
  condition: { kind: "ITEMS_STOCK_BELOW", product_id: "card", grade: "challenge", threshold: 20 },
});

export const PAUSED = schedule(2, {
  name: "周末抽卡",
  rule: { kind: "RECURRING", cron: "0 10 * * 6", timezone: "Asia/Shanghai" },
  state: "PAUSED",
  pause_reason: { reason: "CONSECUTIVE_FAILURES", detail: "最近 3 次响铃的 Job 都失败了" },
  next_run_at: null,
  consecutive_failures: 3,
  last_run: { outcome: "REJECTED", at: "2026-11-28T02:00:00.000Z", job: null },
  actions: {
    edit: ALLOWED,
    pause: { allowed: false, reason_code: "SCHEDULE_ALREADY_PAUSED", reason: "已经暂停" },
    resume: ALLOWED,
    trigger: ALLOWED,
    delete: ALLOWED,
  },
});

export const DONE = schedule(3, {
  name: "一次性试抽",
  rule: { kind: "ONCE", at: "2026-11-25T08:00:00.000Z" },
  state: "DONE",
  next_run_at: null,
  actions: { edit: FINISHED, pause: FINISHED, resume: FINISHED, trigger: FINISHED, delete: ALLOWED },
});

export const SYSTEM = schedule(4, {
  name: "证据过期清理",
  origin: "SYSTEM",
  job: { type: "card.sweep", params: {} },
  last_run: null,
  health: { last_round_at: "2026-11-29T00:00:00.000Z", last_success_at: "2026-11-20T00:00:00.000Z", overdue: true },
  actions: { edit: SYSTEM_READONLY, pause: ALLOWED, resume: NOT_PAUSED, trigger: ALLOWED, delete: SYSTEM_READONLY },
});

export const SCHEDULES = page([DAILY, PAUSED, DONE, SYSTEM]) satisfies Schemas["SchedulePage"];

/** The daily schedule's rings: a manual one first (newest), then a submitted and a missed one. */
export const DAILY_RUNS = page([
  {
    id: "01a22551-0000-7000-8000-000000000003",
    due_at: "2026-11-29T05:00:00.000Z",
    outcome: "SUBMITTED",
    manual: true,
    job: summary(81, "RUNNING"),
    detail: null,
  },
  {
    id: "01a22551-0000-7000-8000-000000000002",
    due_at: "2026-11-29T01:00:00.000Z",
    outcome: "SUBMITTED",
    manual: false,
    job: summary(80),
    detail: null,
  },
  {
    id: "01a22551-0000-7000-8000-000000000001",
    due_at: "2026-11-27T01:00:00.000Z",
    outcome: "MISSED",
    manual: false,
    job: null,
    detail: "错过 1 次",
  },
]) satisfies Schemas["ScheduleRunPage"];

const restorable = { restore: ALLOWED, purge: ALLOWED } as const;

/** Deleted items and the deleted album, newest first. */
export const TRASH_ITEM = {
  kind: "ITEM",
  id: itemId(1),
  title: "fire-21-1",
  thumbnail: null,
  deleted_at: "2026-11-29T04:00:00.000Z",
  deletion_generation: 1,
  actions: restorable,
} satisfies Schemas["TrashEntry"];

export const TRASH_ALBUM = {
  kind: "ALBUM",
  id: ALBUM_ID,
  title: "新手册",
  thumbnail: null,
  deleted_at: "2026-11-29T03:30:00.000Z",
  deletion_generation: 2,
  actions: restorable,
} satisfies Schemas["TrashEntry"];

export const TRASH_SOURCELESS = {
  kind: "ITEM",
  id: itemId(10),
  title: "combo-1",
  thumbnail: null,
  deleted_at: "2026-11-29T03:00:00.000Z",
  deletion_generation: 1,
  actions: restorable,
} satisfies Schemas["TrashEntry"];

export const TRASH = page([TRASH_ITEM, TRASH_ALBUM, TRASH_SOURCELESS]) satisfies Schemas["TrashEntryPage"];

/** What S3 answers for `input` (新建生产's 执行方式): the schedule with the server's next due time. */
export const createdSchedule = (input: Schemas["ScheduleInput"], nextRunAt: string): Schedule =>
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
    actions: { edit: ALLOWED, pause: ALLOWED, resume: NOT_PAUSED, trigger: ALLOWED, delete: ALLOWED },
  }) satisfies Schedule;
