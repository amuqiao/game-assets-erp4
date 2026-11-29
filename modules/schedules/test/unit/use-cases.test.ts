// S1–S3, S6–S11 on the in-memory store (ADR-0040 §2.6, ADR-0017 §2, §4): definition checks of create / replace with
// their codes and `validate_only`; replacing, pausing, resuming and deleting with their refusals and audit records;
// «立即执行»; the representation (`actions` from the same refusals, latest ring, failures, health); the start-up sync of
// system schedules.
import { AppError } from "@erp4/platform";
import { describe, expect, test } from "vitest";
import { createHourly, GAME, harness, hourlyInput, tx } from "./fakes.ts";

const create = (h: ReturnType<typeof harness>, body: Record<string, unknown>, validateOnly = false) =>
  h.asUser(() => h.useCases.create(tx, GAME, body as never, validateOnly));

describe("create (S3)", () => {
  test("validate_only checks and writes nothing; the real request writes an ACTIVE schedule and audits it", async () => {
    const h = harness();
    expect(await create(h, hourlyInput(), true)).toEqual({ kind: "CHECKED" });
    expect(h.memory.schedules()).toEqual([]);
    const outcome = await create(h, hourlyInput());
    if (outcome.kind !== "WRITTEN") throw new Error("not written");
    expect(outcome.schedule).toMatchObject({
      origin: "USER",
      state: "ACTIVE",
      next_run_at: "2026-11-29T10:00:00.000Z",
      consecutive_failures: 0,
      last_run: null,
      health: null,
      pause_reason: null,
      actions: {
        edit: { allowed: true },
        pause: { allowed: true },
        resume: { allowed: false, reason_code: "SCHEDULE_NOT_PAUSED" },
        trigger: { allowed: true },
        delete: { allowed: true },
      },
    });
    expect(h.audit.map((a) => a.action)).toEqual(["SCHEDULE_CREATE"]);
  });

  test.each([
    ["an unknown type", { job: { type: "cards.nope", params: {} } }, "SCHEDULE_JOB_TYPE_NOT_SCHEDULABLE"],
    ["an internal type", { job: { type: "cards.internal", params: {} } }, "SCHEDULE_JOB_TYPE_NOT_SCHEDULABLE"],
    ["an object action", { job: { type: "cards.object", params: {} } }, "SCHEDULE_JOB_TYPE_NOT_SCHEDULABLE"],
    ["another game's type", { job: { type: "other.draw", params: {} } }, "SCHEDULE_JOB_TYPE_NOT_SCHEDULABLE"],
    ["parameters off the schema", { job: { type: "cards.draw", params: { count: 0 } } }, "VALIDATION_FAILED"],
    [
      "a six-field cron",
      { rule: { kind: "RECURRING", cron: "0 0 * * * *", timezone: "UTC" } },
      "SCHEDULE_RULE_INVALID",
    ],
    [
      "an unknown zone",
      { rule: { kind: "RECURRING", cron: "0 * * * *", timezone: "Mars/Base" } },
      "SCHEDULE_RULE_INVALID",
    ],
    ["a one-off in the past", { rule: { kind: "ONCE", at: "2026-11-29T09:00:00Z" } }, "SCHEDULE_RULE_INVALID"],
  ])("refuses %s", async (_what, extra, code) => {
    const h = harness();
    await expect(create(h, hourlyInput(extra))).rejects.toMatchObject({ code });
    await expect(create(h, hourlyInput(extra), true)).rejects.toMatchObject({ code });
    expect(h.memory.schedules()).toEqual([]);
  });

  test("parameter errors point under /job/params", async () => {
    const h = harness();
    await expect(create(h, hourlyInput({ job: { type: "cards.draw", params: { count: 0 } } }))).rejects.toMatchObject({
      errors: [expect.objectContaining({ pointer: "/job/params/count" })],
    });
  });

  test("a condition that can never be judged is SCHEDULE_CONDITION_INVALID; PENDING items are only a passing state", async () => {
    const h = harness();
    const condition = { kind: "ITEMS_STOCK_BELOW", product_id: "ghost", threshold: 3 };
    h.setStock(new AppError("PRODUCT_NOT_FOUND", { detail: "ghost" }));
    await expect(create(h, hourlyInput({ condition }))).rejects.toMatchObject({ code: "SCHEDULE_CONDITION_INVALID" });
    h.setStock(new AppError("GRADE_LADDER_PENDING"));
    expect((await create(h, hourlyInput({ condition }))).kind).toBe("WRITTEN");
  });
});

describe("replace, pause, resume, delete (S6–S9)", () => {
  test("replacing an ACTIVE schedule re-plans from now and restarts counted_from; a PAUSED one stays paused", async () => {
    const h = harness();
    const id = await createHourly(h);
    h.time.set("2026-11-29T10:20:00Z");
    const daily = { kind: "RECURRING", cron: "0 3 * * *", timezone: "Asia/Shanghai" };
    const replaced = await h.asUser(() =>
      h.useCases.replace(tx, GAME, id, hourlyInput({ name: "每日", rule: daily }) as never, false),
    );
    expect(replaced).toMatchObject({
      kind: "WRITTEN",
      schedule: { name: "每日", next_run_at: "2026-11-29T19:00:00.000Z" },
    });
    expect(h.memory.schedule(id).counted_from.toISOString()).toBe("2026-11-29T10:20:00.000Z");
    await h.asUser(() => h.useCases.pause(tx, GAME, id));
    await h.asUser(() => h.useCases.replace(tx, GAME, id, hourlyInput() as never, false));
    expect(h.memory.schedule(id)).toMatchObject({ state: "PAUSED", pause_reason: "MANUAL", next_run_at: null });
    expect(h.audit.map((a) => a.action)).toEqual([
      "SCHEDULE_CREATE",
      "SCHEDULE_UPDATE",
      "SCHEDULE_PAUSE",
      "SCHEDULE_UPDATE",
    ]);
  });

  test("validate_only of a replace writes nothing", async () => {
    const h = harness();
    const id = await createHourly(h);
    const before = h.memory.schedule(id);
    expect(await h.asUser(() => h.useCases.replace(tx, GAME, id, hourlyInput({ name: "改" }) as never, true))).toEqual({
      kind: "CHECKED",
    });
    expect(h.memory.schedule(id)).toEqual(before);
  });

  test("pause and resume refuse the wrong state; resume re-plans from now", async () => {
    const h = harness();
    const id = await createHourly(h);
    await expect(h.asUser(() => h.useCases.resume(tx, GAME, id))).rejects.toMatchObject({
      code: "SCHEDULE_NOT_PAUSED",
    });
    const paused = await h.asUser(() => h.useCases.pause(tx, GAME, id));
    expect(paused).toMatchObject({
      state: "PAUSED",
      pause_reason: { reason: "MANUAL" },
      next_run_at: null,
      actions: { pause: { allowed: false, reason_code: "SCHEDULE_ALREADY_PAUSED" }, resume: { allowed: true } },
    });
    await expect(h.asUser(() => h.useCases.pause(tx, GAME, id))).rejects.toMatchObject({
      code: "SCHEDULE_ALREADY_PAUSED",
    });
    h.time.set("2026-11-29T12:30:00Z");
    expect(await h.asUser(() => h.useCases.resume(tx, GAME, id))).toMatchObject({
      state: "ACTIVE",
      next_run_at: "2026-11-29T13:00:00.000Z",
    });
  });

  test("finished schedules only delete; deleting removes the rings too", async () => {
    const h = harness();
    const created = await create(h, hourlyInput({ rule: { kind: "ONCE", at: "2026-11-29T10:00:00Z" } }));
    if (created.kind !== "WRITTEN") throw new Error("not written");
    const id = created.schedule.id;
    await h.scan("2026-11-29T10:00:10Z");
    const view = await h.useCases.get(tx, GAME, id);
    expect(view.state).toBe("DONE");
    expect(view.actions).toMatchObject({
      edit: { reason_code: "SCHEDULE_FINISHED" },
      trigger: { reason_code: "SCHEDULE_FINISHED" },
      delete: { allowed: true },
    });
    for (const op of [
      (): Promise<unknown> => h.useCases.pause(tx, GAME, id),
      () => h.useCases.trigger(tx, GAME, id, undefined),
      () => h.useCases.replace(tx, GAME, id, hourlyInput() as never, false),
    ])
      await expect(h.asUser(op)).rejects.toMatchObject({ code: "SCHEDULE_FINISHED" });
    await h.asUser(() => h.useCases.remove(tx, GAME, id));
    expect(h.memory.schedules()).toEqual([]);
    expect(h.memory.runs(id)).toEqual([]);
    await expect(h.useCases.get(tx, GAME, id)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  test("an unknown game is GAME_NOT_FOUND; another game's schedule is NOT_FOUND", async () => {
    const h = harness();
    const id = await createHourly(h);
    expect(() => h.useCases.requireGame("nope")).toThrow(expect.objectContaining({ code: "GAME_NOT_FOUND" }));
    await expect(h.useCases.get(tx, "other", id)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("trigger (S10)", () => {
  test("submits now as SCHEDULE with the request id, records a manual ring, works while paused, state unchanged", async () => {
    const h = harness();
    const id = await createHourly(h);
    await h.asUser(() => h.useCases.pause(tx, GAME, id));
    const triggered = await h.asUser(() => h.useCases.trigger(tx, GAME, id, "k-1"));
    expect(triggered.replayed).toBe(false);
    expect(h.jobs.job(triggered.job.id)).toMatchObject({
      source: "SCHEDULE",
      source_ref: { kind: "SCHEDULE", id },
      request_id: "req-1",
      idempotency_key: "k-1",
    });
    expect(h.memory.runs(id)).toMatchObject([{ outcome: "SUBMITTED", manual: true, job_id: triggered.job.id }]);
    expect(h.memory.schedule(id).state).toBe("PAUSED");
    expect(h.audit.map((a) => a.action)).toEqual(["SCHEDULE_CREATE", "SCHEDULE_PAUSE", "SCHEDULE_TRIGGER"]);
    const replay = await h.asUser(() => h.useCases.trigger(tx, GAME, id, "k-1"));
    expect(replay).toMatchObject({ replayed: true, job: { id: triggered.job.id } });
    expect(h.memory.runs(id)).toHaveLength(1);
  });

  test("a definition that no longer holds refuses with SCHEDULE_DEFINITION_INVALID", async () => {
    const h = harness();
    const id = await createHourly(h);
    h.jobs.removeType("cards.draw");
    await expect(h.asUser(() => h.useCases.trigger(tx, GAME, id, undefined))).rejects.toMatchObject({
      code: "SCHEDULE_DEFINITION_INVALID",
    });
    expect((await h.useCases.get(tx, GAME, id)).actions.trigger).toMatchObject({
      allowed: false,
      reason_code: "SCHEDULE_DEFINITION_INVALID",
    });
  });
});

describe("list and rings (S1, S11)", () => {
  test("DONE is left out unless asked for; the latest ring and its Job are embedded", async () => {
    const h = harness();
    const hourly = await createHourly(h);
    const once = await create(h, hourlyInput({ name: "一次", rule: { kind: "ONCE", at: "2026-11-29T10:00:00Z" } }));
    if (once.kind !== "WRITTEN") throw new Error("not written");
    await h.scan("2026-11-29T10:00:10Z");
    const page = await h.useCases.list(tx, GAME, { scope: "GAME", page: 1, page_size: 50 });
    expect(page.items.map((s) => s.id)).toEqual([hourly]);
    expect(page.items[0]?.last_run).toMatchObject({
      outcome: "SUBMITTED",
      job: { type: "cards.draw", state: "QUEUED" },
    });
    const all = await h.useCases.list(tx, GAME, { scope: "GAME", state: ["DONE"], page: 1, page_size: 50 });
    expect(all.items.map((s) => s.id)).toEqual([once.schedule.id]);
    const runs = await h.useCases.runs(tx, GAME, hourly, { page: 1, page_size: 50 });
    expect(runs).toMatchObject({
      total: 1,
      items: [{ outcome: "SUBMITTED", manual: false, job: { state: "QUEUED" } }],
    });
  });
});

describe("system schedules", () => {
  const declared = (cron = "0 3 * * *", params: Record<string, unknown> = {}) => [
    {
      game_id: null,
      owner: "items",
      key: "reclaim_blobs",
      name: "原件回收",
      cron,
      timezone: "UTC",
      job: { type: "items.reclaim", params },
    },
  ];
  const sync = (h: ReturnType<typeof harness>, rows: ReturnType<typeof declared>, at: string) =>
    h.service.syncSystem(tx, rows, new Date(at));

  test("sync creates, keeps next_run_at and a pause when nothing changed, re-plans a changed rule, deletes the gone", async () => {
    const h = harness();
    expect(await sync(h, declared(), "2026-11-29T00:00:00Z")).toEqual({
      created: ["/items/reclaim_blobs"],
      updated: [],
      removed: [],
    });
    const [row] = h.memory.schedules();
    if (row === undefined) throw new Error("no row");
    expect(row).toMatchObject({ origin: "SYSTEM", game_id: null, next_run_at: new Date("2026-11-29T03:00:00Z") });
    expect(await sync(h, declared(), "2026-11-29T05:00:00Z")).toEqual({ created: [], updated: [], removed: [] });
    expect(h.memory.schedule(row.id).next_run_at?.toISOString()).toBe("2026-11-29T03:00:00.000Z");
    await h.asUser(() => h.useCases.pause(tx, GAME, row.id));
    await sync(h, declared("0 4 * * *"), "2026-11-29T05:00:00Z");
    expect(h.memory.schedule(row.id)).toMatchObject({ state: "PAUSED", rule: { cron: "0 4 * * *" } });
    await h.asUser(() => h.useCases.resume(tx, GAME, row.id));
    await sync(h, declared("0 6 * * *"), "2026-11-29T05:00:00Z");
    expect(h.memory.schedule(row.id).next_run_at?.toISOString()).toBe("2026-11-29T06:00:00.000Z");
    expect(await sync(h, [], "2026-11-29T05:00:00Z")).toMatchObject({ removed: ["/items/reclaim_blobs"] });
    expect(h.memory.schedules()).toEqual([]);
  });

  test("system schedules are read-only, may name INTERNAL types, and carry health", async () => {
    const h = harness();
    await sync(h, declared(), "2026-11-25T00:00:00Z");
    const [row] = h.memory.schedules();
    if (row === undefined) throw new Error("no row");
    h.time.set("2026-11-29T05:00:00Z");
    const view = await h.useCases.get(tx, GAME, row.id);
    expect(view).toMatchObject({
      origin: "SYSTEM",
      actions: {
        edit: { reason_code: "SCHEDULE_SYSTEM_READONLY" },
        delete: { reason_code: "SCHEDULE_SYSTEM_READONLY" },
        trigger: { allowed: true },
      },
      health: { last_round_at: null, last_success_at: null, overdue: true },
    });
    await expect(h.asUser(() => h.useCases.remove(tx, GAME, row.id))).rejects.toMatchObject({
      code: "SCHEDULE_SYSTEM_READONLY",
    });
    const platform = await h.useCases.list(tx, GAME, { scope: "PLATFORM", page: 1, page_size: 50 });
    expect(platform.items.map((s) => s.id)).toEqual([row.id]);
    const triggered = await h.asUser(() => h.useCases.trigger(tx, GAME, row.id, undefined));
    expect(h.jobs.job(triggered.job.id)).toMatchObject({ game_id: null, type: "items.reclaim" });
  });
});
