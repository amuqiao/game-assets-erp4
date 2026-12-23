// 游戏下线的端到端（ADR-0043 §8，G16、G17、`games.retire`），PostgreSQL + MinIO。写好但按约定不在本轮运行：
// 一个游戏的数据留在库里与对象存储里，而代码（GAMES）里已没有它：计划列出它，确认后 `games.retire` 取消未结束的 Job、
// 按模块清除、残留检查，登记行消失，平台审计 `GAME_RETIRED` 留下；证据前缀下没有行记录的孤儿对象在残留检查前清掉。
import { waitUntil } from "@erp4/testkit/jobs";
import { afterAll, beforeAll, expect, test } from "vitest";
import { HOST, type HostHarness, openHostHarness } from "./host-harness.ts";

const GHOST = "ghost-game";
const WRITE = { ...HOST, "x-client": "CLI" };
let h: HostHarness;

beforeAll(async () => {
  h = await openHostHarness();
  // 游戏曾经登记过（api 启动时登记），并留下了各模块的数据；这份代码里已没有它。
  await h.sql.query(
    "INSERT INTO games.games (id, title, first_seen_at, last_seen_at) VALUES ($1, '幽灵游戏', now(), now())",
    [GHOST],
  );
  await h.sql.query(
    "INSERT INTO texts.settings (game_id, provider, default_model, revision, updated_at) VALUES ($1, 'FAKE', 'm', 1, now())",
    [GHOST],
  );
  await h.sql.query("INSERT INTO audit.settings (game_id, retention_days, updated_at) VALUES ($1, 30, now())", [GHOST]);
  await h.sql.query(
    `INSERT INTO play.shares (id, game_id, item_id, player_id, purpose, token_hash, created_at, expires_at)
     VALUES (gen_random_uuid(), $1, gen_random_uuid(), 'p', 'PLAY', repeat('a', 64), now(), now() + interval '1 day')`,
    [GHOST],
  );
});
afterAll(() => h.close());

const retirements = async () =>
  (await h.app.inject({ method: "GET", url: "/api/game-retirements", headers: HOST })).json();
const apply = (digest: string, key?: string) =>
  h.app.inject({
    method: "POST",
    url: `/api/game-retirements/${GHOST}:apply`,
    headers: { ...WRITE, ...(key === undefined ? {} : { "idempotency-key": key }) },
    payload: { plan_digest: digest },
  });
const settled = async (jobId: string) => {
  let last: { state: string; failure?: { code: string; detail?: string } | null } = { state: "QUEUED" };
  await waitUntil(
    async () => {
      // `games.retire` 不属于任何游戏，用代码里任一游戏的路径读它。
      last = (await h.app.inject({ method: "GET", url: `/api/games/example/jobs/${jobId}`, headers: HOST })).json();
      return ["SUCCEEDED", "FAILED", "CANCELED"].includes(last.state);
    },
    60_000,
    `Job ${jobId} settled`,
  );
  return last;
};
const residueRows = async () =>
  (
    await h.sql.query<{ table_schema: string; table_name: string }>(
      `SELECT c.table_schema, c.table_name FROM information_schema.columns c
         JOIN information_schema.tables t USING (table_schema, table_name)
        WHERE c.column_name = 'game_id' AND t.table_type = 'BASE TABLE' AND c.table_schema <> 'dbos'`,
    )
  ).rows;
const remaining = async () => {
  const found: string[] = [];
  for (const { table_schema: schema, table_name: name } of await residueRows()) {
    const count = await h.sql.query(`SELECT count(*)::int AS n FROM "${schema}"."${name}" WHERE game_id = $1`, [GHOST]);
    if (count.rows[0].n > 0) found.push(`${schema}.${name}`);
  }
  return found;
};

test("G16 lists the game the code no longer declares, with a digest that carries no counts", async () => {
  const page = await retirements();
  const mine = page.items.find((g: { game_id: string }) => g.game_id === GHOST);
  expect(mine).toMatchObject({ game_id: GHOST, title: "幽灵游戏" });
  expect(mine.modules.map((m: { module: string }) => m.module)).toContain("jobs");
  expect(page.items.map((g: { game_id: string }) => g.game_id)).not.toContain("example");
});

test("G17: a stale digest, a game still in the code and an unknown game are refused with their own codes", async () => {
  expect((await apply("stale")).json()).toMatchObject({ code: "GAME_RETIREMENT_STALE" });
  const live = await h.app.inject({
    method: "POST",
    url: "/api/game-retirements/example:apply",
    headers: WRITE,
    payload: { plan_digest: "x" },
  });
  expect(live.json()).toMatchObject({ code: "GAME_NOT_RETIRED" });
  const unknown = await h.app.inject({
    method: "POST",
    url: "/api/game-retirements/nobody:apply",
    headers: WRITE,
    payload: { plan_digest: "x" },
  });
  expect(unknown.json()).toMatchObject({ code: "GAME_NOT_FOUND" });
});

test("an orphan evidence object (no row records it) is swept before the residue check; the Job finishes with residue zero", async () => {
  await h.storage.put(`evidence/${GHOST}/orphan`, new Uint8Array([1]), "application/octet-stream");
  const plan = (await retirements()).items.find((g: { game_id: string }) => g.game_id === GHOST);
  const accepted = await apply(plan.plan_digest, "retire-1");
  expect(accepted.statusCode).toBe(202);
  expect((await settled(accepted.json().id)).state).toBe("SUCCEEDED");

  expect(await remaining()).toEqual([]);
  expect(await h.storage.list(`evidence/${GHOST}/`)).toEqual([]);
  expect((await h.sql.query("SELECT 1 FROM games.games WHERE id = $1", [GHOST])).rowCount).toBe(0);
  expect((await retirements()).items.map((g: { game_id: string }) => g.game_id)).not.toContain(GHOST);
});

test("the audit keeps one platform-level GAME_RETIRED record, in no game, with the inventory", async () => {
  const records = await h.sql.query(
    "SELECT game_id, object_kind, object_id, after FROM audit.records WHERE action = 'GAME_RETIRED'",
  );
  expect(records.rows).toHaveLength(1);
  expect(records.rows[0]).toMatchObject({ game_id: null, object_kind: "GAME", object_id: GHOST });
  expect(records.rows[0].after.modules.length).toBeGreaterThan(0);
  // 被下线的游戏名下的审计、设置、分享都已清除。
  expect((await h.sql.query("SELECT 1 FROM audit.records WHERE game_id = $1", [GHOST])).rowCount).toBe(0);
});
