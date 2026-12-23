// 从迁移后的真实库读发布引用。发布事务先锁册，改名必须等它提交再判断旧格式是否可移动。
import { randomUUID } from "node:crypto";
import { type Audit, createDatabase, createLogger, type Database, runInContext } from "@erp4/platform";
import { createTestDatabase, migrateDatabase, type TestDatabase } from "@erp4/testkit";
import { waitUntil } from "@erp4/testkit/jobs";
import pg from "pg";
import { afterAll, beforeAll, expect, test } from "vitest";
import { exporterRenameBlockedChecker, migrateExporters } from "../../application/exporter-rename.ts";
import { exporterStore } from "../../infrastructure/exporter-store.ts";

let db: TestDatabase;
let database: Database;
let worker: pg.Client;
const id = randomUUID();
const game = { id: "g", exporters: [{ format: "next", formerly: ["old"] }] };
const audits: unknown[] = [];
const deps = {
  store: exporterStore(),
  registry: { games: [game], game: () => game } as never,
  audit: { record: async (_tx: unknown, entry: unknown) => void audits.push(entry) } as unknown as Audit,
};
const start = () =>
  runInContext({ request_id: randomUUID(), source: "STARTUP" }, () =>
    database.transaction((tx) => migrateExporters(tx, deps)),
  );

beforeAll(async () => {
  db = await createTestDatabase();
  await migrateDatabase(db.url);
  database = createDatabase({ url: db.url, poolMax: 5, logger: createLogger({ level: "fatal" }) });
  worker = new pg.Client({ connectionString: db.url });
  await worker.connect();
});
afterAll(async () => {
  await worker.end();
  await database.close();
  await db.drop();
});

test("a concurrent publication blocks rename until withdrawal on the migrated schema", async () => {
  await worker.query(
    "INSERT INTO albums.albums(id,game_id,name,exporter,state,created_at,updated_at) VALUES ($1,'g','draft','old','DRAFT',now(),now())",
    [id],
  );
  const checker = exporterRenameBlockedChecker(deps);
  expect(await database.transaction((tx) => checker.check(tx, "g"))).toEqual([]);
  await worker.query("BEGIN");
  try {
    await worker.query("SELECT id FROM albums.albums WHERE id=$1 FOR UPDATE", [id]);
    const renaming = start();
    await waitUntil(
      async () =>
        (
          await worker.query(
            "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE pg_backend_pid() = ANY(pg_blocking_pids(pid))) AS blocked",
          )
        ).rows[0].blocked,
      10000,
      "rename waits for publishing worker",
    );
    await worker.query(
      "INSERT INTO albums.releases(album_id,game_id,album_name,revision,review_digest,rule_version,archives,item_ids,published_at) VALUES ($1,'g','draft',1,'d','v',$2,'{}',now())",
      [id, JSON.stringify([{ format: "old", size: 1, sha256: "a".repeat(64) }])],
    );
    await worker.query("UPDATE albums.albums SET state='PUBLISHED',revision=1,published_at=now() WHERE id=$1", [id]);
    await worker.query("COMMIT");
    expect([...(await renaming)]).toEqual([]);
  } finally {
    await worker.query("ROLLBACK");
  }
  expect(audits).toEqual([]);
  expect(await database.transaction((tx) => checker.check(tx, "g"))).toHaveLength(1);
  const format = async () =>
    (await worker.query("SELECT exporter FROM albums.albums WHERE id=$1", [id])).rows[0].exporter;
  expect(await format()).toBe("old");
  await worker.query("DELETE FROM albums.releases WHERE album_id=$1", [id]);
  await worker.query("UPDATE albums.albums SET state='DRAFT', revision=2,published_at=null WHERE id=$1", [id]);
  expect([...(await start())]).toEqual([["g", 1]]);
  expect(await format()).toBe("next");
  expect(audits).toHaveLength(1);
});
