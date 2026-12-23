// System schedules on the assembled host (ADR-0017 §1, §3; ADR-0014 §7; roadmap M5 step 3): the api's start-up sync of
// every module and game declaration (one row per game, platform ones with no game), idempotent, keeping a pause and an
// unchanged rule's next ring, deleting what is no longer declared; then the chain sync → due → the engine's minute task
// runs the schedules scan → the maintenance Job → health; and the first minute task after a restart submits nothing
// twice. The DBOS minute schedule is left out: the test runs the minute task itself (`runMaintenance`, the same three
// parts as the tick), so no tick depends on the wall clock. "Due" is arranged by moving `next_run_at` into the past.

import { Writable } from "node:stream";
import type { SystemScheduleRow } from "@erp4/mod-schedules";
import { createAudit, createLogger } from "@erp4/platform";
import { waitUntil } from "@erp4/testkit/jobs";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  assembleHost,
  createAudioSends,
  createFakeMatcher,
  createImageSends,
  GAMES,
  type Host,
} from "../../host/index.ts";
import { syncSystemSchedules } from "../../host/process.ts";
import { HOST, type HostHarness, openHostHarness } from "./host-harness.ts";

// biome-ignore lint/suspicious/noExplicitAny: response bodies are read loosely; their shapes are the OpenAPI's.
type Json = Record<string, any>;

const GAME = "example";
const WRITE = { ...HOST, "x-client": "CLI" };
const logger = createLogger({ level: "error", destination: new Writable({ write: (_c, _e, done) => done() }) });

let h: HostHarness;

beforeAll(async () => {
  h = await openHostHarness({ minuteSchedule: false });
});

afterAll(async () => {
  await h?.close();
});

const sync = (now: Date, host: Host = h.host) => syncSystemSchedules(host, { database: h.database, logger }, now);
const syncRows = (rows: readonly SystemScheduleRow[], now: Date) =>
  syncSystemSchedules({ ...h.host, systemSchedules: rows }, { database: h.database, logger }, now);

interface Row {
  id: string;
  game_id: string | null;
  owner: string;
  key: string;
  cron: string;
  timezone: string;
  job_type: string;
  state: string;
  next_run_at: Date | null;
  last_success_at: Date | null;
}

async function rows(): Promise<Row[]> {
  const { rows: found } = await h.sql.query<Row>(
    `SELECT id, game_id, owner, key, cron, timezone, job_type, state, next_run_at, last_success_at
       FROM schedules.schedules WHERE origin = 'SYSTEM' ORDER BY coalesce(game_id, ''), owner, key`,
  );
  return found;
}

async function rowOf(gameId: string | null, owner: string, key: string): Promise<Row> {
  const row = (await rows()).find((r) => r.game_id === gameId && r.owner === owner && r.key === key);
  if (row === undefined) throw new Error(`no system schedule ${gameId}/${owner}/${key}`);
  return row;
}

async function call(method: "GET" | "POST", path: string): Promise<{ status: number; body: Json }> {
  const response = await h.app.inject({
    method,
    url: `/api/games/${GAME}${path}`,
    headers: method === "GET" ? HOST : WRITE,
  });
  return { status: response.statusCode, body: response.body === "" ? {} : (response.json() as Json) };
}

/** Makes the schedule due a minute ago (inside the five-minute grace: it rings, it is not missed). */
const makeDue = (id: string) =>
  h.sql.query("UPDATE schedules.schedules SET next_run_at = now() - interval '1 minute' WHERE id = $1", [id]);

async function jobsOf(scheduleId: string): Promise<Json[]> {
  const { rows: found } = await h.sql.query(
    `SELECT id, type, game_id, state, source, source_ref_kind, source_ref_id, idempotency_key, request_id, finished_at
       FROM jobs.jobs WHERE source_ref_id = $1 ORDER BY created_at, id`,
    [scheduleId],
  );
  return found;
}

async function runsOf(scheduleId: string): Promise<Json[]> {
  const { rows: found } = await h.sql.query(
    "SELECT outcome, manual, job_id, due_at, settled_at, job_state FROM schedules.runs WHERE schedule_id = $1 ORDER BY created_at, id",
    [scheduleId],
  );
  return found;
}

const GAME_IDS = GAMES.map((g) => g.id);
const EXPECTED = [
  ...GAME_IDS.flatMap((g) => [`${g}/audio/purge_evidence`, `${g}/audit/purge_expired`, `${g}/images/purge_evidence`]),
  "/albums/reclaim_archives",
  "/items/reclaim_blobs",
  "/jobs/purge_files",
  "/jobs/purge_ticks",
].sort();
const identity = (r: Pick<Row, "game_id" | "owner" | "key">) => `${r.game_id ?? ""}/${r.owner}/${r.key}`;

describe("start-up sync", () => {
  test("writes every declaration once per game, the platform ones with no game; a second sync changes nothing", async () => {
    const t0 = new Date();
    const first = await sync(t0);
    expect([...first.created].sort()).toEqual(EXPECTED);
    expect([first.updated, first.removed]).toEqual([[], []]);
    const written = await rows();
    expect(written.map(identity).sort()).toEqual(EXPECTED);
    expect(written.filter((r) => r.game_id === null).map((r) => r.key)).toEqual([
      "reclaim_archives",
      "reclaim_blobs",
      "purge_files",
      "purge_ticks",
    ]);
    expect(await rowOf(null, "jobs", "purge_files")).toMatchObject({
      cron: "0 * * * *",
      timezone: "UTC",
      job_type: "jobs.purge_files",
      state: "ACTIVE",
    });
    expect(written.every((r) => r.state === "ACTIVE" && r.next_run_at !== null && r.next_run_at > t0)).toBe(true);

    const again = await sync(new Date(t0.getTime() + 10 * 60_000));
    expect(again).toEqual({ created: [], updated: [], removed: [] });
    expect(await rows()).toEqual(written);
  });

  test("a paused schedule stays paused, also when its rule changes; an unchanged rule keeps its next ring", async () => {
    const reclaim = await rowOf(null, "items", "reclaim_blobs");
    expect((await call("POST", `/schedules/${reclaim.id}:pause`)).status).toBe(200);
    const before = await rows();
    const later = new Date(Date.now() + 2 * 60 * 60_000);
    const changed = h.host.systemSchedules.map((r) =>
      r.owner === "items" || r.owner === "jobs" ? { ...r, cron: "15 2 * * *" } : r,
    );
    const report = await syncRows(changed, later);
    expect([...report.updated].sort()).toEqual(["/items/reclaim_blobs", "/jobs/purge_files", "/jobs/purge_ticks"]);
    expect(await rowOf(null, "items", "reclaim_blobs")).toMatchObject({
      cron: "15 2 * * *",
      state: "PAUSED",
      next_run_at: null,
    });
    // The changed rule of an ACTIVE schedule rings next from the sync's time; the others keep theirs.
    const purge = await rowOf(null, "jobs", "purge_files");
    expect(purge.next_run_at?.getTime()).toBeGreaterThan(later.getTime());
    expect(purge.next_run_at?.getUTCHours()).toBe(2);
    expect(purge.next_run_at?.getUTCMinutes()).toBe(15);
    const untouched = (r: Row) => r.owner !== "items" && r.owner !== "jobs";
    expect((await rows()).filter(untouched)).toEqual(before.filter(untouched));

    // Back to the declarations: still paused until resumed by hand.
    await sync(new Date());
    expect((await rowOf(null, "items", "reclaim_blobs")).state).toBe("PAUSED");
    expect((await call("POST", `/schedules/${reclaim.id}:resume`)).status).toBe(200);
    expect((await rowOf(null, "items", "reclaim_blobs")).state).toBe("ACTIVE");
  });

  test("a declaration that is gone: its row is deleted; declared again, it comes back", async () => {
    const gone = h.host.systemSchedules.filter((r) => !(r.game_id === GAME && r.owner === "audit"));
    const report = await syncRows(gone, new Date());
    expect(report).toEqual({ created: [], updated: [], removed: [`${GAME}/audit/purge_expired`] });
    expect((await rows()).map(identity)).not.toContain(`${GAME}/audit/purge_expired`);
    expect((await sync(new Date())).created).toEqual([`${GAME}/audit/purge_expired`]);
  });
});

describe("the minute task runs the schedules scan", () => {
  test("sync → due → the maintenance Job → health", async () => {
    const reclaim = await rowOf(null, "items", "reclaim_blobs");
    // Never succeeded and created long ago: overdue.
    await h.sql.query(
      "UPDATE schedules.schedules SET created_at = now() - interval '7 days', last_success_at = NULL WHERE id = $1",
      [reclaim.id],
    );
    await makeDue(reclaim.id);
    const due = (await rowOf(null, "items", "reclaim_blobs")).next_run_at as Date;
    expect((await call("GET", `/schedules/${reclaim.id}`)).body.health).toMatchObject({ overdue: true });

    await h.engine.runMaintenance();
    const [job] = await jobsOf(reclaim.id);
    expect(job).toMatchObject({
      type: "items.reclaim_blobs",
      game_id: null,
      source: "SCHEDULE",
      source_ref_kind: "SCHEDULE",
      idempotency_key: `schedule:${reclaim.id}:${due.toISOString()}`,
      request_id: `schedule:${reclaim.id}:${due.toISOString()}`,
    });
    expect(await runsOf(reclaim.id)).toMatchObject([{ outcome: "SUBMITTED", manual: false, job_id: job?.id }]);
    expect((await rowOf(null, "items", "reclaim_blobs")).next_run_at?.getTime()).toBeGreaterThan(Date.now());
    await waitUntil(
      async () => (await jobsOf(reclaim.id))[0]?.state === "SUCCEEDED",
      20_000,
      "the reclaim Job succeeded",
    );

    // The next due ring settles the first one: its success is the schedule's health.
    await makeDue(reclaim.id);
    await h.engine.runMaintenance();
    const finishedAt = (await jobsOf(reclaim.id))[0]?.finished_at as Date;
    expect((await runsOf(reclaim.id))[0]).toMatchObject({ job_state: "SUCCEEDED", settled_at: expect.any(Date) });
    expect((await rowOf(null, "items", "reclaim_blobs")).last_success_at).toEqual(finishedAt);
    const health = (await call("GET", `/schedules/${reclaim.id}`)).body.health as Json;
    expect(health).toMatchObject({ overdue: false, last_success_at: finishedAt.toISOString() });
  });

  test("the first minute task after a restart submits nothing twice", async () => {
    const audit = await rowOf(GAME, "audit", "purge_expired");
    await makeDue(audit.id);
    const due = (await rowOf(GAME, "audit", "purge_expired")).next_run_at as Date;
    await h.engine.runMaintenance();
    expect(await jobsOf(audit.id)).toHaveLength(1);

    // Restart: the worker stops, a new host on the same database launches its worker and runs the minute task at once
    // (what DBOS's start-up look-back may do), twice.
    await h.engine.shutdown();
    const restarted = assembleHost({
      platform: { database: h.database, storage: h.storage, audit: createAudit(), logger },
      settings: {
        jobs: { compute_threads: 1 },
        production: {},
        items: { import_max_bytes: 1024 * 1024 },
        images: {},
        audio: {},
      },
      engine: {
        databaseUrl: h.testDb.url,
        computeThreads: 1,
        applicationName: "erp4-test",
        queuePollingMs: 50,
        minuteSchedule: false,
      },
      images: { openai: null, sends: createImageSends(), matcher: createFakeMatcher() },
      audio: { gemini: null, sends: createAudioSends() },
      texts: { openai: null },
    });
    await restarted.engine.launchWorker();
    try {
      await restarted.engine.runMaintenance();
      await restarted.engine.runMaintenance();
      const jobs = await jobsOf(audit.id);
      expect(jobs).toHaveLength(1);
      expect(await runsOf(audit.id)).toMatchObject([{ outcome: "SUBMITTED", job_id: jobs[0]?.id }]);

      // Even a ring of the same due time again (its row put back) replays the same Job through the submission key.
      await h.sql.query("UPDATE schedules.schedules SET next_run_at = $2 WHERE id = $1", [audit.id, due]);
      await restarted.engine.runMaintenance();
      expect((await jobsOf(audit.id)).map((j) => j.id)).toEqual([jobs[0]?.id]);
      expect((await runsOf(audit.id)).every((r) => r.job_id === null || r.job_id === jobs[0]?.id)).toBe(true);
    } finally {
      await restarted.engine.shutdown();
    }
  });
});
