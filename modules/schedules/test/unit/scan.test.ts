// The scan on the in-memory store with a pinned clock (ADR-0017 §1–§2): submission with the reserved key and the
// SCHEDULE source, settlement before the ring, no overlap (manual rings included), three consecutive failures pause
// (REJECTED counts, CANCELED and manual rings do not, `counted_from` restarts the count), missed rings recorded once and
// never run, one-off rules DONE / EXPIRED, conditions, definitions that stopped holding, and one row's error leaving
// the others alone.
import { AppError } from "@erp4/platform";
import { describe, expect, test } from "vitest";
import { createHourly, GAME, type Harness, harness, hourlyInput, tx } from "./fakes.ts";

const outcomes = (h: Harness, id: string) => h.memory.runs(id).map((r) => r.outcome);
const lastJob = (h: Harness, id: string) => {
  const run = h.memory.runs(id).at(-1);
  if (run?.job_id == null) throw new Error("no job");
  return run.job_id;
};

describe("submission", () => {
  test("a due schedule submits once with key schedule:<id>:<due>, source SCHEDULE and its source_ref", async () => {
    const h = harness();
    const id = await createHourly(h);
    expect(h.memory.schedule(id).next_run_at?.toISOString()).toBe("2026-11-29T10:00:00.000Z");
    await h.scan("2026-11-29T09:59:30Z");
    expect(h.jobs.jobs()).toHaveLength(0);
    await h.scan("2026-11-29T10:00:20Z");
    const [job] = h.jobs.jobs();
    expect(job).toMatchObject({
      game_id: GAME,
      type: "cards.draw",
      params: { count: 3 },
      idempotency_key: `schedule:${id}:2026-11-29T10:00:00.000Z`,
      request_id: `schedule:${id}:2026-11-29T10:00:00.000Z`,
      source: "SCHEDULE",
      source_ref: { kind: "SCHEDULE", id },
    });
    const schedule = h.memory.schedule(id);
    expect(schedule.next_run_at?.toISOString()).toBe("2026-11-29T11:00:00.000Z");
    expect(schedule.last_round_at?.toISOString()).toBe("2026-11-29T10:00:20.000Z");
    expect(schedule.last_job_id).toBe(job?.id);
    expect(h.memory.runs(id)).toMatchObject([
      { outcome: "SUBMITTED", manual: false, job_id: job?.id, due_at: new Date("2026-11-29T10:00:00Z") },
    ]);
  });

  test("a replayed key (the due time's Job already exists) records SUBMITTED with that Job, no second Job", async () => {
    const h = harness();
    const id = await createHourly(h);
    await h.jobs.engine.admit(tx, {
      game_id: GAME,
      type: "cards.draw",
      params: { count: 3 },
      idempotency_key: `schedule:${id}:2026-11-29T10:00:00.000Z`,
      source: "SCHEDULE",
      request_id: "earlier",
    });
    await h.scan("2026-11-29T10:00:20Z");
    expect(h.jobs.jobs()).toHaveLength(1);
    expect(h.memory.runs(id)).toMatchObject([{ outcome: "SUBMITTED", detail: expect.stringMatching(/防重键/) }]);
  });
});

describe("overlap and settlement", () => {
  test("an unfinished Job skips the next ring; once finished it is settled and the ring submits", async () => {
    const h = harness();
    const id = await createHourly(h);
    await h.scan("2026-11-29T10:00:10Z");
    await h.scan("2026-11-29T11:00:10Z");
    expect(outcomes(h, id)).toEqual(["SUBMITTED", "SKIPPED_RUNNING"]);
    h.jobs.finish(lastJobOfOutcome(h, id, "SUBMITTED"), "SUCCEEDED");
    await h.scan("2026-11-29T12:00:10Z");
    expect(outcomes(h, id)).toEqual(["SUBMITTED", "SKIPPED_RUNNING", "SUBMITTED"]);
    const [first] = h.memory.runs(id);
    expect(first).toMatchObject({ job_state: "SUCCEEDED", settled_at: new Date("2026-11-29T12:00:10Z") });
    expect(h.memory.schedule(id).last_success_at).not.toBeNull();
  });

  test("a manual trigger's Job counts as running for the scan (no overlap whichever comes first)", async () => {
    const h = harness();
    const id = await createHourly(h);
    await h.asUser(() => h.useCases.trigger(tx, GAME, id, undefined));
    await h.scan("2026-11-29T10:00:10Z");
    expect(outcomes(h, id)).toEqual(["SUBMITTED", "SKIPPED_RUNNING"]);
    expect(h.memory.runs(id)[0]?.manual).toBe(true);
    expect(h.jobs.jobs()).toHaveLength(1);
  });
});

function lastJobOfOutcome(h: Harness, id: string, outcome: string): string {
  const run = h.memory
    .runs(id)
    .filter((r) => r.outcome === outcome)
    .at(-1);
  if (run?.job_id == null) throw new Error(`no ${outcome} run with a job`);
  return run.job_id;
}

describe("consecutive failures", () => {
  /** Rings hour by hour; `fate` finishes each submitted Job before the next ring. */
  async function ringHours(h: Harness, hours: number, fate: (index: number) => "SUCCEEDED" | "FAILED" | "CANCELED") {
    for (let i = 0; i < hours; i += 1) {
      const hour = String(10 + i).padStart(2, "0");
      await h.scan(`2026-11-29T${hour}:00:10Z`);
      const run = h.memory
        .schedules()
        .flatMap((s) => h.memory.runs(s.id))
        .at(-1);
      if (run?.outcome === "SUBMITTED" && run.job_id !== null) h.jobs.finish(run.job_id, fate(i));
    }
  }

  test("three FAILED Jobs pause at the next ring; CANCELED neither counts nor clears; a success clears", async () => {
    const h = harness();
    const id = await createHourly(h);
    const fates = ["FAILED", "CANCELED", "FAILED", "SUCCEEDED", "FAILED", "FAILED", "CANCELED", "FAILED"] as const;
    await ringHours(h, fates.length + 1, (i) => fates[i] ?? "SUCCEEDED");
    expect(outcomes(h, id)).toEqual([...fates.map(() => "SUBMITTED"), "PAUSED"]);
    expect(h.memory.schedule(id)).toMatchObject({
      state: "PAUSED",
      pause_reason: "CONSECUTIVE_FAILURES",
      next_run_at: null,
    });
    const view = await h.useCases.get(tx, GAME, id);
    expect(view.consecutive_failures).toBe(3);
  });

  test("refusals at admission are REJECTED and count: the third pauses at once", async () => {
    const h = harness();
    const id = await createHourly(h);
    h.jobs.refuse("cards.draw", new AppError("PRODUCT_NOT_FOUND", { detail: "card" }));
    await h.scan("2026-11-29T10:00:10Z");
    await h.scan("2026-11-29T11:00:10Z");
    expect(h.memory.schedule(id).state).toBe("ACTIVE");
    await h.scan("2026-11-29T12:00:10Z");
    expect(outcomes(h, id)).toEqual(["REJECTED", "REJECTED", "REJECTED"]);
    expect(h.memory.runs(id)[0]?.detail).toMatch(/^PRODUCT_NOT_FOUND/);
    expect(h.memory.schedule(id)).toMatchObject({ state: "PAUSED", pause_reason: "CONSECUTIVE_FAILURES" });
    expect(h.jobs.jobs()).toHaveLength(0);
  });

  test("manual rings never count; resuming restarts the count from then (counted_from)", async () => {
    const h = harness();
    const id = await createHourly(h);
    h.jobs.refuse("cards.draw", new AppError("PRODUCT_NOT_FOUND"));
    await h.scan("2026-11-29T10:00:10Z");
    await h.scan("2026-11-29T11:00:10Z");
    await h.asUser(() => h.useCases.pause(tx, GAME, id));
    h.time.set("2026-11-29T11:30:00Z");
    await h.asUser(() => h.useCases.resume(tx, GAME, id));
    expect((await h.useCases.get(tx, GAME, id)).consecutive_failures).toBe(0);
    await h.scan("2026-11-29T12:00:10Z");
    await h.scan("2026-11-29T13:00:10Z");
    expect(h.memory.schedule(id).state).toBe("ACTIVE");
    h.jobs.allow("cards.draw");
    const manual = await h.asUser(() => h.useCases.trigger(tx, GAME, id, undefined));
    h.jobs.finish(manual.job.id, "FAILED");
    expect((await h.useCases.get(tx, GAME, id)).consecutive_failures).toBe(2);
  });
});

describe("missed and one-off", () => {
  test("a ring beyond the 5-minute grace is MISSED with the count, nothing is run, the next due time is from now", async () => {
    const h = harness();
    const id = await createHourly(h);
    await h.scan("2026-11-29T13:20:00Z");
    expect(h.jobs.jobs()).toHaveLength(0);
    expect(h.memory.runs(id)).toMatchObject([{ outcome: "MISSED", detail: "错过 4 次", job_id: null }]);
    expect(h.memory.schedule(id).next_run_at?.toISOString()).toBe("2026-11-29T14:00:00.000Z");
  });

  test("a one-off schedule rings once and is DONE; missed it is EXPIRED", async () => {
    const h = harness();
    const once = (at: string, name: string) =>
      h.asUser(() =>
        h.useCases.create(tx, GAME, { ...hourlyInput(), name, rule: { kind: "ONCE", at } } as never, false),
      );
    const done = await once("2026-11-29T10:00:00Z", "一次");
    const missed = await once("2026-11-29T10:01:00Z", "错过");
    if (done.kind !== "WRITTEN" || missed.kind !== "WRITTEN") throw new Error("not written");
    await h.scan("2026-11-29T10:00:30Z");
    await h.scan("2026-11-29T10:30:00Z");
    expect(h.memory.schedule(done.schedule.id)).toMatchObject({ state: "DONE", next_run_at: null });
    expect(outcomes(h, done.schedule.id)).toEqual(["SUBMITTED"]);
    expect(h.memory.schedule(missed.schedule.id)).toMatchObject({ state: "EXPIRED", next_run_at: null });
    expect(outcomes(h, missed.schedule.id)).toEqual(["EXPIRED"]);
    expect(h.jobs.jobs()).toHaveLength(1);
  });

  test("a one-off schedule whose condition does not hold is DONE too, the record says why (R1)", async () => {
    const h = harness();
    h.setStock(10);
    const created = await h.asUser(() =>
      h.useCases.create(
        tx,
        GAME,
        {
          ...hourlyInput(),
          rule: { kind: "ONCE", at: "2026-11-29T10:00:00Z" },
          condition: { kind: "ITEMS_STOCK_BELOW", product_id: "card", threshold: 5 },
        } as never,
        false,
      ),
    );
    if (created.kind !== "WRITTEN") throw new Error("not written");
    await h.scan("2026-11-29T10:00:30Z");
    expect(h.memory.schedule(created.schedule.id).state).toBe("DONE");
    expect(h.memory.runs(created.schedule.id)).toMatchObject([
      { outcome: "CONDITION_FALSE", detail: expect.stringMatching(/库存 10.*一次性/) },
    ]);
  });
});

describe("conditions and definitions", () => {
  test("stock below the threshold submits, at or above records CONDITION_FALSE, an error pauses (CONDITION_ERROR)", async () => {
    const h = harness();
    h.setStock(2);
    const id = await createHourly(h, { condition: { kind: "ITEMS_STOCK_BELOW", product_id: "card", threshold: 3 } });
    await h.scan("2026-11-29T10:00:10Z");
    h.jobs.finish(lastJob(h, id), "SUCCEEDED");
    h.setStock(3);
    await h.scan("2026-11-29T11:00:10Z");
    h.setStock(new AppError("GRADE_LADDER_PENDING", { detail: "card" }));
    await h.scan("2026-11-29T12:00:10Z");
    expect(outcomes(h, id)).toEqual(["SUBMITTED", "CONDITION_FALSE", "PAUSED"]);
    expect(h.memory.schedule(id)).toMatchObject({ state: "PAUSED", pause_reason: "CONDITION_ERROR" });
    expect(h.memory.schedule(id).pause_detail).toMatch(/GRADE_LADDER_PENDING/);
  });

  test("a Job type that disappeared pauses the schedule (DEFINITION_INVALID) and refuses resume", async () => {
    const h = harness();
    const id = await createHourly(h);
    h.jobs.removeType("cards.draw");
    await h.scan("2026-11-29T10:00:10Z");
    expect(h.memory.schedule(id)).toMatchObject({ state: "PAUSED", pause_reason: "DEFINITION_INVALID" });
    expect(outcomes(h, id)).toEqual(["PAUSED"]);
    await expect(h.asUser(() => h.useCases.resume(tx, GAME, id))).rejects.toMatchObject({
      code: "SCHEDULE_DEFINITION_INVALID",
    });
    expect(await h.configChecker.check(tx, GAME)).toMatchObject([{ object: { kind: "SCHEDULE", id } }]);
    h.jobs.restoreType("cards.draw");
    expect(await h.configChecker.check(tx, GAME)).toEqual([]);
  });
});

describe("isolation", () => {
  test("one row's error rolls back that row only and is logged; the others ring", async () => {
    const h = harness();
    const broken = await createHourly(h, { name: "坏" });
    const fine = await createHourly(h, { name: "好", job: { type: "cards.sell", params: {} } });
    h.jobs.refuse("cards.draw", new Error("connection reset"));
    await h.scan("2026-11-29T10:00:10Z");
    expect(h.memory.runs(broken)).toEqual([]);
    expect(h.memory.schedule(broken).next_run_at?.toISOString()).toBe("2026-11-29T10:00:00.000Z");
    expect(h.logged).toMatchObject([{ event: "schedules.ring_failed", schedule_id: broken }]);
    expect(outcomes(h, fine)).toEqual(["SUBMITTED"]);
  });
});
