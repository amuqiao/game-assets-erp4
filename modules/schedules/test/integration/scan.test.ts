// The scan on PostgreSQL with real Jobs (ADR-0017 §1–§2, the three lines of defence of an unattended paid entry):
// no overlap, manual triggers included, and no duplicate scheduled Job whichever comes first or runs concurrently
// (row lock + SKIP LOCKED + the `schedule:<id>:<due>` key); three consecutive failures pause (REJECTED counts, manual
// rings do not, `counted_from` restarts); missed rings are recorded once and never run; one-off DONE / EXPIRED; a
// definition that stopped holding pauses; one row's error rolls back that row only and is not picked again this round.
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import { asCli, GAME, type Harness, helpers, openHarness } from "./harness.ts";

let h: Harness;
let t: ReturnType<typeof helpers>;

beforeAll(async () => {
  h = await openHarness();
  t = helpers(h);
});
afterAll(() => h.close());
afterEach(async () => {
  // Each test has its own schedules: a later test's scan must not ring them.
  await h.engine.database.pool.query("DELETE FROM schedules.schedules");
  h.setNow("2030-01-01T09:58:00Z");
  h.brokenProducts.clear();
  h.logged.length = 0;
});

const hourly = (job: { type: string; params: Record<string, unknown> }, extra: Record<string, unknown> = {}) => ({
  name: "定时",
  rule: { kind: "RECURRING", cron: "0 * * * *", timezone: "UTC" },
  job,
  ...extra,
});
const gate = (name: string) => ({ type: "fixture.gate", params: { gate: name } });
const failing = { type: "fixture.flaky", params: { failures: 100, code: "FIXTURE_BROKEN" } };
const outcomes = async (id: string) => (await t.runs(id)).map((r) => (r.manual ? `manual:${r.outcome}` : r.outcome));

test("no overlap with a manual trigger first: the ring is SKIPPED_RUNNING; after the Job ends it settles and submits", async () => {
  const id = await t.create(hourly(gate("overlap-1")));
  const manual = await t.trigger(id);
  await t.scan("2030-01-01T10:00:10Z");
  expect(await outcomes(id)).toEqual(["manual:SUBMITTED", "SKIPPED_RUNNING"]);
  expect(await t.jobs(id)).toHaveLength(1);
  await h.engine.probe.openGate("overlap-1");
  await t.wait(manual.job.id, "SUCCEEDED");
  await t.scan("2030-01-01T11:00:10Z");
  expect(await outcomes(id)).toEqual(["manual:SUBMITTED", "SKIPPED_RUNNING", "SUBMITTED"]);
  const [settled] = await t.runs(id);
  expect(settled).toMatchObject({ job_state: "SUCCEEDED", settled_at: new Date("2030-01-01T11:00:10Z") });
  const jobs = await t.jobs(id);
  expect(jobs.map((j) => j.idempotency_key)).toEqual([null, `schedule:${id}:2030-01-01T11:00:00.000Z`]);
  expect(jobs.every((j) => j.source === "SCHEDULE")).toBe(true);
});

test("scan first, trigger second: the trigger submits its own Job; only one scheduled Job exists", async () => {
  const id = await t.create(hourly(gate("overlap-2")));
  await t.scan("2030-01-01T10:00:10Z");
  await t.trigger(id);
  const jobs = await t.jobs(id);
  expect(jobs).toHaveLength(2);
  expect(jobs.filter((j) => j.idempotency_key?.startsWith("schedule:"))).toHaveLength(1);
  await h.engine.probe.openGate("overlap-2");
});

test("a trigger holding the row makes a concurrent scan skip it; the next scan sees the manual Job running", async () => {
  const id = await t.create(hourly(gate("overlap-3")));
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let locked: () => void = () => {};
  const isLocked = new Promise<void>((resolve) => {
    locked = resolve;
  });
  const trigger = asCli(() =>
    h.engine.database.transaction(async (tx) => {
      const triggered = await h.parts.useCases.trigger(tx, GAME, id, undefined);
      locked();
      await held;
      return triggered;
    }),
  );
  await isLocked;
  await t.scan("2030-01-01T10:00:10Z");
  expect(await t.runs(id)).toEqual([]);
  release();
  await trigger;
  await t.scan("2030-01-01T10:00:40Z");
  expect(await outcomes(id)).toEqual(["manual:SUBMITTED", "SKIPPED_RUNNING"]);
  expect(await t.jobs(id)).toHaveLength(1);
  await h.engine.probe.openGate("overlap-3");
});

test("two concurrent scans of the same minute submit one Job and record one ring", async () => {
  const id = await t.create(hourly(gate("overlap-4")));
  await Promise.all([t.scan("2030-01-01T10:00:10Z"), t.scan("2030-01-01T10:00:10Z")]);
  expect(await outcomes(id)).toEqual(["SUBMITTED"]);
  expect(await t.jobs(id)).toHaveLength(1);
  await h.engine.probe.openGate("overlap-4");
});

test("a key replay finds the due time's existing Job: no second scheduled Job", async () => {
  const id = await t.create(hourly(gate("replay")));
  const key = `schedule:${id}:2030-01-01T10:00:00.000Z`;
  await asCli(() =>
    h.engine.database.transaction((tx) =>
      h.engine.engine.admit(tx, {
        game_id: GAME,
        type: "fixture.gate",
        params: { gate: "replay" },
        idempotency_key: key,
        source: "SCHEDULE",
        source_ref: { kind: "SCHEDULE", id },
        request_id: key,
      }),
    ),
  );
  await t.scan("2030-01-01T10:00:10Z");
  expect(await t.jobs(id)).toHaveLength(1);
  expect(await t.runs(id)).toMatchObject([{ outcome: "SUBMITTED", detail: expect.stringMatching(/防重键/) }]);
  await h.engine.probe.openGate("replay");
});

test("three consecutive FAILED Jobs pause at the next ring; a manual failure does not count; resume restarts the count", async () => {
  const id = await t.create(hourly(failing));
  const ringAndFail = async (iso: string) => {
    await t.scan(iso);
    const last = (await t.runs(id)).at(-1);
    if (last?.outcome === "SUBMITTED" && last.job_id !== null) await t.wait(last.job_id, "FAILED");
  };
  await ringAndFail("2030-01-01T10:00:10Z");
  await ringAndFail("2030-01-01T11:00:10Z");
  h.setNow("2030-01-01T11:30:00Z");
  const manual = await t.trigger(id);
  await t.wait(manual.job.id, "FAILED");
  await ringAndFail("2030-01-01T12:00:10Z");
  expect((await t.row(id)).state).toBe("ACTIVE");
  expect((await t.get(id)).consecutive_failures).toBe(2);
  await t.scan("2030-01-01T13:00:10Z");
  expect(await outcomes(id)).toEqual(["SUBMITTED", "SUBMITTED", "manual:SUBMITTED", "SUBMITTED", "PAUSED"]);
  expect(await t.row(id)).toMatchObject({ state: "PAUSED", pause_reason: "CONSECUTIVE_FAILURES", next_run_at: null });
  expect((await t.get(id)).consecutive_failures).toBe(3);
  h.setNow("2030-01-01T13:30:00Z");
  await asCli(() => h.engine.database.transaction((tx) => h.parts.useCases.resume(tx, GAME, id)));
  expect((await t.get(id)).consecutive_failures).toBe(0);
  expect((await t.row(id)).next_run_at?.toISOString()).toBe("2030-01-01T14:00:00.000Z");
});

test("refusals at admission are REJECTED and count towards the pause; nothing is submitted", async () => {
  const id = await t.create(hourly({ type: "fixture.hooked", params: { value: 1, refuse: true } }));
  await t.scan("2030-01-01T10:00:10Z");
  await t.scan("2030-01-01T11:00:10Z");
  await t.scan("2030-01-01T12:00:10Z");
  expect(await outcomes(id)).toEqual(["REJECTED", "REJECTED", "REJECTED"]);
  expect((await t.runs(id))[0]?.detail).toMatch(/^FIXTURE_BROKEN/);
  expect(await t.row(id)).toMatchObject({ state: "PAUSED", pause_reason: "CONSECUTIVE_FAILURES" });
  expect(await t.jobs(id)).toEqual([]);
});

test("a missed ring is MISSED with the count, nothing is run, the next due time is from now", async () => {
  const id = await t.create(hourly(gate("missed")));
  await t.scan("2030-01-01T13:20:00Z");
  expect(await t.runs(id)).toMatchObject([{ outcome: "MISSED", detail: "错过 4 次", job_id: null }]);
  expect(await t.jobs(id)).toEqual([]);
  expect((await t.row(id)).next_run_at?.toISOString()).toBe("2030-01-01T14:00:00.000Z");
});

test("one-off schedules: rung once they are DONE (kept, listed only on request); missed they are EXPIRED", async () => {
  const done = await t.create({ ...hourly(gate("once")), rule: { kind: "ONCE", at: "2030-01-01T10:00:00Z" } });
  const late = await t.create({ ...hourly(gate("once")), rule: { kind: "ONCE", at: "2030-01-01T10:01:00Z" } });
  await t.scan("2030-01-01T10:00:30Z");
  await t.scan("2030-01-01T10:30:00Z");
  expect(await t.row(done)).toMatchObject({ state: "DONE", next_run_at: null });
  expect(await outcomes(done)).toEqual(["SUBMITTED"]);
  expect(await t.row(late)).toMatchObject({ state: "EXPIRED", next_run_at: null });
  expect(await outcomes(late)).toEqual(["EXPIRED"]);
  const list = (state?: ("DONE" | "EXPIRED")[]) =>
    h.engine.database.transaction((tx) =>
      h.parts.useCases.list(tx, GAME, { scope: "GAME", page: 1, page_size: 50, ...(state ? { state } : {}) }),
    );
  expect((await list()).items.map((s) => s.id)).toEqual([late]);
  expect((await list(["DONE"])).items.map((s) => s.id)).toEqual([done]);
  await h.engine.probe.openGate("once");
});

test("a definition that stopped holding pauses the schedule and is a configuration issue", async () => {
  const id = await t.create(hourly(gate("definition")));
  // The code changed: the stored parameters no longer parse.
  await h.engine.database.pool.query(`UPDATE schedules.schedules SET job_params = '{"gate": 1}'::jsonb WHERE id = $1`, [
    id,
  ]);
  await t.scan("2030-01-01T10:00:10Z");
  expect(await t.row(id)).toMatchObject({ state: "PAUSED", pause_reason: "DEFINITION_INVALID" });
  expect(await outcomes(id)).toEqual(["PAUSED"]);
  const issues = await h.engine.database.transaction((tx) => h.parts.configChecker.check(tx, GAME));
  expect(issues).toMatchObject([{ object: { kind: "SCHEDULE", id } }]);
});

test("one row's error rolls back that row only (its settlement too), is logged, and is not picked again this round", async () => {
  const broken = await t.create(
    hourly(gate("isolation"), { condition: { kind: "ITEMS_STOCK_BELOW", product_id: "boom", threshold: 1 } }),
  );
  const fine = await t.create(hourly(gate("isolation-ok"), { name: "好" }));
  // A settled-able ring on the broken row: the rolled-back savepoint must undo its settlement as well.
  const manual = await t.trigger(broken);
  await h.engine.probe.openGate("isolation");
  await t.wait(manual.job.id, "SUCCEEDED");
  h.brokenProducts.add("boom");
  await t.scan("2030-01-01T10:00:10Z");
  expect(await t.runs(broken)).toMatchObject([{ manual: true, settled_at: null }]);
  expect((await t.row(broken)).next_run_at?.toISOString()).toBe("2030-01-01T10:00:00.000Z");
  expect(h.logged).toMatchObject([{ event: "schedules.ring_failed", schedule_id: broken }]);
  expect(await outcomes(fine)).toEqual(["SUBMITTED"]);
  // Next minute it rings normally once the dependency is back.
  h.brokenProducts.clear();
  h.stock = 5;
  await t.scan("2030-01-01T10:01:10Z");
  expect(await outcomes(broken)).toEqual(["manual:SUBMITTED", "CONDITION_FALSE"]);
  await h.engine.probe.openGate("isolation-ok");
});

test("system schedules: concurrent start-up syncs insert once; a re-sync keeps next_run_at; the platform scope lists them", async () => {
  const row = {
    game_id: null,
    owner: "jobs",
    key: "purge_files",
    name: "临时文件清理",
    cron: "0 * * * *",
    timezone: "UTC",
    job: { type: "fixture.ok", params: { value: 1 } },
  };
  const sync = (iso: string) =>
    h.engine.database.transaction((tx) => h.parts.service.syncSystem(tx, [row], new Date(iso)));
  const reports = await Promise.all([sync("2030-01-01T09:58:00Z"), sync("2030-01-01T09:58:00Z")]);
  expect(reports.flatMap((r) => r.created)).toEqual(["/jobs/purge_files"]);
  await sync("2030-01-01T10:30:00Z");
  const { rows } = await h.engine.database.pool.query<{ id: string; next_run_at: Date }>(
    "SELECT id, next_run_at FROM schedules.schedules WHERE origin = 'SYSTEM'",
  );
  expect(rows).toHaveLength(1);
  expect(rows[0]?.next_run_at.toISOString()).toBe("2030-01-01T10:00:00.000Z");
  const platform = await h.engine.database.transaction((tx) =>
    h.parts.useCases.list(tx, GAME, { scope: "PLATFORM", page: 1, page_size: 50 }),
  );
  expect(platform.items).toMatchObject([{ origin: "SYSTEM", health: { overdue: false } }]);
  const removed = await h.engine.database.transaction((tx) =>
    h.parts.service.syncSystem(tx, [], new Date("2030-01-01T10:30:00Z")),
  );
  expect(removed.removed).toEqual(["/jobs/purge_files"]);
});
