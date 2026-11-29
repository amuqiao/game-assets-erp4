// What the schedules integration tests share: a migrated database, the fixture Job engine with a launched worker (so
// Jobs really finish and the scan settles real states), and the module wired over the SQL store with a pinned clock.
// The stock condition is a stand-in (its SQL is the items module's, tested there).
import { JOBS_ERRORS, migrateEngine } from "@erp4/jobs";
import {
  AppError,
  createAudit,
  createErrorRegistry,
  type FrozenRegistry,
  PLATFORM_ERRORS,
  runInContext,
} from "@erp4/platform";
import { createTestDatabase, type TestDatabase } from "@erp4/testkit";
import { applyJobsSchema, createFixtureEngine, type EngineParts, FIXTURE_ERRORS, waitForJob } from "@erp4/testkit/jobs";
import { SCHEDULES_ERRORS } from "../../contract/errors.ts";
import { schedulesParts } from "../../module.ts";

export const GAME = "example";

type Game = FrozenRegistry["games"][number];

export interface Harness {
  readonly testDb: TestDatabase;
  readonly engine: EngineParts;
  readonly parts: ReturnType<typeof schedulesParts>;
  readonly logged: unknown[];
  /** The clock of user operations. */
  setNow(iso: string): void;
  /** Product ids whose stock read fails with a plain error (a broken dependency, not a business refusal). */
  readonly brokenProducts: Set<string>;
  stock: number;
  close(): Promise<void>;
}

export async function openHarness(): Promise<Harness> {
  const testDb = await createTestDatabase();
  await applyJobsSchema(testDb.url);
  await migrateEngine(testDb.url);
  const engine = createFixtureEngine({ databaseUrl: testDb.url, engine: { minuteSchedule: false } });
  await engine.engine.launchWorker();
  const games = [{ id: GAME, jobs: [] } as unknown as Game];
  let now = new Date("2030-01-01T09:58:00Z");
  const logged: unknown[] = [];
  const harness: Harness = {
    testDb,
    engine,
    logged,
    brokenProducts: new Set(),
    stock: 0,
    setNow(iso) {
      now = new Date(iso);
    },
    parts: schedulesParts({
      registry: {
        games,
        game: (id) => games.find((g) => g.id === id),
        errors: createErrorRegistry([...PLATFORM_ERRORS, ...JOBS_ERRORS, ...FIXTURE_ERRORS, ...SCHEDULES_ERRORS]),
      },
      database: engine.database,
      audit: createAudit(),
      logger: { error: ((entry: unknown) => logged.push(entry)) as never },
      jobs: engine.engine,
      items: {
        countStock: async (_tx, _game, query) => {
          if (harness.brokenProducts.has(query.product_id)) throw new Error("stock service unreachable");
          if (query.product_id === "ghost") throw new AppError("PRODUCT_NOT_FOUND", { detail: "ghost" });
          return harness.stock;
        },
      },
      now: () => new Date(now.getTime()),
    }),
    async close() {
      await engine.engine.shutdown();
      await engine.probe.close();
      await engine.database.close();
      await testDb.drop();
    },
  };
  return harness;
}

export const asCli = <T>(work: () => Promise<T>) => runInContext({ request_id: "req-test", source: "CLI" }, work);

export function helpers(h: Harness) {
  const db = h.engine.database;
  const pool = db.pool;
  return {
    async create(body: Record<string, unknown>): Promise<string> {
      const outcome = await asCli(() =>
        db.transaction((tx) => h.parts.useCases.create(tx, GAME, body as never, false)),
      );
      if (outcome.kind !== "WRITTEN") throw new Error("not written");
      return outcome.schedule.id;
    },
    scan: (iso: string) => db.transaction((tx) => h.parts.service.scan(tx, new Date(iso))),
    trigger: (id: string, key?: string) =>
      asCli(() => db.transaction((tx) => h.parts.useCases.trigger(tx, GAME, id, key))),
    get: (id: string) => db.transaction((tx) => h.parts.useCases.get(tx, GAME, id)),
    async runs(id: string) {
      const { rows } = await pool.query<{
        outcome: string;
        manual: boolean;
        job_id: string | null;
        detail: string | null;
        due_at: Date;
        settled_at: Date | null;
        job_state: string | null;
      }>(
        "SELECT outcome, manual, job_id, detail, due_at, settled_at, job_state FROM schedules.runs WHERE schedule_id = $1 ORDER BY created_at, id",
        [id],
      );
      return rows;
    },
    async row(id: string) {
      const { rows } = await pool.query<{
        state: string;
        pause_reason: string | null;
        next_run_at: Date | null;
        last_job_id: string | null;
      }>("SELECT state, pause_reason, next_run_at, last_job_id FROM schedules.schedules WHERE id = $1", [id]);
      const [row] = rows;
      if (row === undefined) throw new Error(`schedule ${id} missing`);
      return row;
    },
    /** Every Job the schedule submitted (by `source_ref_id`), oldest first. */
    async jobs(id: string) {
      const { rows } = await pool.query<{ id: string; state: string; idempotency_key: string | null; source: string }>(
        "SELECT id, state, idempotency_key, source FROM jobs.jobs WHERE source_ref_id = $1 ORDER BY created_at, id",
        [id],
      );
      return rows;
    },
    wait: (jobId: string, state: "SUCCEEDED" | "FAILED" | "CANCELED") => waitForJob(h.engine.engine, db, jobId, state),
  };
}
