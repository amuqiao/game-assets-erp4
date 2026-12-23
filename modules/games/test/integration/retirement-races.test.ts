// 游戏模块内部的并发回归，真实 PostgreSQL、对象存储和 Job 查询。整机下线由 server 集成测试覆盖。
import { randomUUID } from "node:crypto";
import { AppError, createAudit, runInContext } from "@erp4/platform";
import { createTestDatabase, migrateDatabase, type TestDatabase } from "@erp4/testkit";
import { createFixtureEngine, type EngineParts, waitUntil } from "@erp4/testkit/jobs";
import { afterAll, beforeAll, expect, test } from "vitest";
import { registerGames } from "../../application/register-games.ts";
import { commitRetire, executeRetire, type RetireDeps, retirementDigest } from "../../application/retirement.ts";
import { gameRegistrations, upgradeLedger } from "../../infrastructure/game-registrations.ts";

let db: TestDatabase;
let h: EngineParts;
beforeAll(async () => {
  db = await createTestDatabase();
  await migrateDatabase(db.url);
  h = createFixtureEngine({ databaseUrl: db.url });
  await h.storage.ensureBucket();
});
afterAll(async () => {
  await h.engine.shutdown();
  await h.probe.close();
  h.storage.close();
  await h.database.close();
  await db.drop();
});

function barrier() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

const registrations = gameRegistrations();
const now = new Date("2026-12-25T00:00:00Z");
const register = (id: string) =>
  h.database.transaction((tx) =>
    registerGames(
      tx,
      {
        registry: { games: [{ id, title: "重新登记" }] } as never,
        games: registrations,
        jobs: h.engine,
      },
      now,
    ),
  );

async function seedRetirement(id: string, state: "QUEUED" | "RUNNING") {
  const job = randomUUID();
  await h.database.pool.query(
    "INSERT INTO games.games (id,title,first_seen_at,last_seen_at) VALUES ($1,'待清理',$2,$2)",
    [id, new Date(now.getTime() - 1000)],
  );
  await h.database.pool.query(
    `INSERT INTO jobs.jobs(id,game_id,type,state,root_job_id,params,params_hash,basis,target_kind,target_id,target_action,source,request_id,current_attempt)
    VALUES($1,NULL,'games.retire',$2,$1,'{}',repeat('a',64),'{}','GAME',$3,'retire','CLI','retire-race',1)`,
    [job, state, id],
  );
  await h.database.pool.query(`INSERT INTO jobs.attempts(id,job_id,attempt,state) VALUES($1,$2,1,$3)`, [
    randomUUID(),
    job,
    state,
  ]);
  return job;
}

test.each(["QUEUED", "RUNNING"] as const)(
  "registration rejects the persisted %s retirement without changing its generation",
  async (state) => {
    const id = `register-${state.toLowerCase()}`;
    const job = await seedRetirement(id, state);
    const before = await h.database.transaction((tx) => registrations.find(tx, id));
    await expect(register(id)).rejects.toMatchObject({ code: "GAME_RETIREMENT_RUNNING" });
    expect(await h.database.transaction((tx) => registrations.find(tx, id))).toEqual(before);
    await h.database.pool.query("UPDATE jobs.jobs SET state='FAILED' WHERE id=$1", [job]);
    await register(id);
    expect((await h.database.transaction((tx) => registrations.find(tx, id)))?.last_seen_at).toEqual(now);
  },
);

test("registration waits for the cleanup lock before checking retirement, then a complete deletion can be registered anew", async () => {
  const id = "register-locked";
  const job = await seedRetirement(id, "RUNNING");
  const locked = barrier(),
    release = barrier();
  const cleanup = h.database.transaction(async (tx) => {
    await registrations.find(tx, id, "UPDATE");
    locked.release();
    await release.promise;
    await registrations.remove(tx, id);
  });
  await locked.promise;
  const registering = register(id);
  // 捕获拒绝，既避免未处理拒绝，也保留真实异常供断言。
  const result = registering.then(
    () => null,
    (error) => error,
  );
  try {
    await waitUntil(
      async () => {
        const waiting = await h.database.pool.query(
          "SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%games%'",
        );
        return waiting.rowCount !== 0;
      },
      5000,
      "registration waiting on cleanup row lock",
    );
  } finally {
    release.release();
    await cleanup;
  }
  expect(await result).toMatchObject({ code: "GAME_RETIREMENT_RUNNING" });
  expect(await h.database.transaction((tx) => registrations.find(tx, id))).toBeNull();
  await h.database.pool.query("UPDATE jobs.jobs SET state='SUCCEEDED' WHERE id=$1", [job]);
  await register(id);
  expect(await h.database.transaction((tx) => registrations.find(tx, id))).toMatchObject({
    first_seen_at: now,
    last_seen_at: now,
  });
});

test("cancellation and registration cannot pass an active evidence sweep, and its stale completion preserves the new game", async () => {
  const id = "register-sweep",
    job = await seedRetirement(id, "RUNNING");
  const row = await h.database.transaction((tx) => registrations.find(tx, id));
  if (row === null) throw new Error("Missing seeded game");
  const started = barrier(),
    finish = barrier();
  const deps: RetireDeps = {
    registry: { game: () => undefined },
    database: h.database,
    games: registrations,
    gameData: {
      ordered: () => [
        {
          owner: "probe",
          after: [],
          inventory: async () => ({ rows: 0, objects: 0, bytes: 0, cost: null }),
          purge: async () => {},
        },
      ],
    },
    residue: {
      rows: async () => [],
      objects: async () => [],
      sweep: async () => {
        started.release();
        await finish.promise;
        return 0;
      },
    },
    jobs: h.engine,
    audit: createAudit(),
    sleep: async () => {},
    poll_ms: 1,
    wait_ms: 1000,
  };
  // 以事务咨询锁模拟 Job 引擎的独占执行租约。取消和 guard 在相同租约下操作持久状态。
  const lease = upgradeLedger();
  const ctx = {
    guard: async (tx: Parameters<typeof registrations.find>[0]) => {
      await lease.lock(tx, job);
      const active = await h.database.pool.query("SELECT state FROM jobs.jobs WHERE id=$1", [job]);
      if (active.rows[0]?.state !== "RUNNING") throw new AppError("JOB_NOT_CANCELABLE");
    },
    progress: async () => {},
  };
  const params = { game_id: id, plan_digest: retirementDigest(row, ["probe"]) };
  const executing = runInContext({ request_id: randomUUID(), source: "CLI" }, () => executeRetire(ctx, deps, params));
  await started.promise;
  const registering = register(id).then(
    () => null,
    (error) => error,
  );
  const canceling = h.database.transaction(async (tx) => {
    await lease.lock(tx, job);
    await h.database.pool.query("UPDATE jobs.jobs SET state='CANCELED' WHERE id=$1", [job]);
  });
  try {
    await waitUntil(
      async () => {
        const waiting = await h.database.pool.query(
          "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'",
        );
        return waiting.rows[0].n >= 2;
      },
      5000,
      "registration and cancellation waiting on evidence sweep",
    );
  } finally {
    finish.release();
  }
  const result = await executing;
  await canceling;
  const refusal = await registering;
  if (refusal !== null) {
    expect(refusal).toMatchObject({ code: "GAME_RETIREMENT_RUNNING" });
    await register(id);
  }
  await h.storage.put(`evidence/${id}/new`, new Uint8Array([7]), "application/octet-stream");
  await expect(h.database.transaction((tx) => commitRetire(tx, deps, id, result))).rejects.toMatchObject({
    code: "GAME_RETIREMENT_STALE",
  });
  expect((await h.database.transaction((tx) => registrations.find(tx, id)))?.last_seen_at).toEqual(now);
  expect(await h.storage.list(`evidence/${id}/`)).toHaveLength(1);
});

test("registration advances generation even when two startups share the same clock value", async () => {
  const id = "register-same-clock";
  await register(id);
  const before = await h.database.transaction((tx) => registrations.find(tx, id));
  await register(id);
  const after = await h.database.transaction((tx) => registrations.find(tx, id));
  expect(after?.first_seen_at).toEqual(before?.first_seen_at);
  expect(after?.last_seen_at.getTime()).toBeGreaterThan(before?.last_seen_at.getTime() ?? Infinity);
});
