// 归档台账的 SQL、行锁与竞态（ADR-0026「正式发布与撤回」，顺序同 ADR-0018 §1）：登记 / 置空 / 撤回后统计引用 / 回收复核，
// 以及回收与发布登记、修订登记互斥。需要迁移里已有 `albums.archives`（合并后由 drizzle-kit 生成）。
// 持锁会话先占住行，监视会话等到另一方被阻塞再放行（不靠睡眠）。
import { randomUUID } from "node:crypto";
import { createDatabase, createLogger, type Database } from "@erp4/platform";
import { createTestDatabase, migrateDatabase, type TestDatabase } from "@erp4/testkit";
import { waitUntil } from "@erp4/testkit/jobs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import { reclaimArchives } from "../../application/reclaim-archives.ts";
import { albumStore } from "../../infrastructure/album-store.ts";
import { archiveLedger } from "../../infrastructure/archive-ledger.ts";

let testDb: TestDatabase;
let database: Database;
let sql: pg.Client;
let holder: pg.Client;
let monitor: pg.Client;
const ledger = archiveLedger();
const storage = { deleted: [] as string[], delete: async (key: string) => void storage.deleted.push(key) };

const sha = (c: string) => c.repeat(64);
const DAY = 24 * 60 * 60 * 1000;
const days = (n: number) => new Date(Date.now() - n * DAY);

beforeAll(async () => {
  testDb = await createTestDatabase();
  await migrateDatabase(testDb.url);
  database = createDatabase({ url: testDb.url, poolMax: 10, logger: createLogger({ level: "fatal" }) });
  sql = new pg.Client({ connectionString: testDb.url });
  await sql.connect();
});
afterAll(async () => {
  await sql.end();
  await database.close();
  await testDb.drop();
});
beforeEach(async () => {
  holder = new pg.Client({ connectionString: testDb.url });
  monitor = new pg.Client({ connectionString: testDb.url });
  await Promise.all([holder.connect(), monitor.connect()]);
  await sql.query("TRUNCATE albums.archives, albums.releases");
  storage.deleted.length = 0;
});
afterEach(async () => {
  await holder.query("ROLLBACK").catch(() => {});
  await Promise.all([holder.end(), monitor.end()]);
});

const since = async (hash: string) =>
  (
    await sql.query<{ unreferenced_since: Date | null }>(
      "SELECT unreferenced_since FROM albums.archives WHERE sha256=$1",
      [hash],
    )
  ).rows[0]?.unreferenced_since;
const insertRow = (hash: string, at: Date | null) =>
  sql.query("INSERT INTO albums.archives (sha256, size_bytes, unreferenced_since) VALUES ($1, 1, $2)", [hash, at]);
const insertRelease = (album: string, revision: number, hashes: string[]) =>
  sql.query(
    `INSERT INTO albums.releases (album_id, game_id, album_name, revision, review_digest, rule_version, archives, item_ids, published_at)
     VALUES ($1, 'g', 'n', $2, 'd', 'v', $3, '{}', now())`,
    [album, revision, JSON.stringify(hashes.map((h) => ({ format: "f", size: 1, sha256: h })))],
  );
const blocked = (what: string, n = 1) =>
  waitUntil(
    async () =>
      ((
        await monitor.query<{ n: number }>(
          "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
        )
      ).rows[0]?.n ?? 0) === n,
    10_000,
    what,
  );

test("register: a new row and an unreferenced row get now(), a referenced row stays empty", async () => {
  await insertRow(sha("a"), null);
  await insertRow(sha("b"), days(10));
  await database.transaction(async (tx) => {
    await ledger.register(tx, sha("a"), 1);
    await ledger.register(tx, sha("b"), 1);
    await ledger.register(tx, sha("c"), 1);
  });
  expect(await since(sha("a"))).toBeNull();
  expect((await since(sha("b")))?.getTime()).toBeGreaterThan(days(1).getTime());
  expect(await since(sha("c"))).toBeInstanceOf(Date);
});

test("claim clears the marker; a row reclaimed meanwhile fails the claim", async () => {
  await insertRow(sha("a"), days(1));
  await database.transaction((tx) => ledger.claim(tx, [sha("a")]));
  expect(await since(sha("a"))).toBeNull();
  await expect(database.transaction((tx) => ledger.claim(tx, [sha("a"), sha("z")]))).rejects.toThrow(/missing/);
});

test("withdrawing one of two revisions sharing a digest does not mark it; the last one does", async () => {
  const [a, b] = [randomUUID(), randomUUID()];
  await insertRow(sha("a"), null);
  await insertRow(sha("b"), null);
  await insertRelease(a, 3, [sha("a"), sha("b")]);
  await insertRelease(b, 5, [sha("a")]);
  const store = albumStore();
  const withdraw = (album: string, revision: number, hashes: string[]) =>
    database.transaction(async (tx) => {
      await store.withdrawRelease(tx, { id: album, revision } as never);
      await ledger.unreference(tx, hashes);
    });
  await withdraw(a, 3, [sha("a"), sha("b")]);
  expect(await since(sha("a"))).toBeNull();
  expect(await since(sha("b"))).toBeInstanceOf(Date);
  expect((await sql.query("SELECT 1 FROM albums.releases WHERE album_id=$1", [a])).rowCount).toBe(0);
  await withdraw(b, 5, [sha("a")]);
  expect(await since(sha("a"))).toBeInstanceOf(Date);
});

test("reclaim removes only rows unreferenced for a full retention and leaves younger and referenced ones", async () => {
  await insertRow(sha("a"), days(2));
  await insertRow(sha("b"), days(0.5));
  await insertRow(sha("c"), null);
  const deleted = await database.transaction((tx) =>
    reclaimArchives(tx, { archives: ledger, storage }, { unreferencedBefore: days(1), limit: 500 }),
  );
  expect(deleted).toEqual([sha("a")]);
  expect(storage.deleted).toEqual([`album-releases/sha256/${sha("a")}`]);
  expect((await sql.query("SELECT sha256 FROM albums.archives ORDER BY sha256")).rows.map((r) => r.sha256)).toEqual([
    sha("b"),
    sha("c"),
  ]);
});

test("a row marked unreferenced that a release still references is an error, nothing is deleted", async () => {
  await insertRow(sha("a"), days(2));
  await insertRelease(randomUUID(), 1, [sha("a")]);
  await expect(
    database.transaction((tx) =>
      reclaimArchives(tx, { archives: ledger, storage }, { unreferencedBefore: days(1), limit: 5 }),
    ),
  ).rejects.toThrow(/referenced/);
  expect(storage.deleted).toEqual([]);
  expect(await since(sha("a"))).toBeInstanceOf(Date);
});

test("a claim holding the row keeps the reclaim away (SKIP LOCKED); once committed the row is no longer expired", async () => {
  await insertRow(sha("a"), days(2));
  let release: () => void = () => {};
  let held: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const holding = new Promise<void>((resolve) => {
    held = resolve;
  });
  const claiming = database.transaction(async (tx) => {
    await ledger.claim(tx, [sha("a")]);
    held();
    await gate;
  });
  await holding;
  const during = await database.transaction((tx) =>
    reclaimArchives(tx, { archives: ledger, storage }, { unreferencedBefore: days(1), limit: 500 }),
  );
  expect(during).toEqual([]);
  release();
  await claiming;
  const after = await database.transaction((tx) =>
    reclaimArchives(tx, { archives: ledger, storage }, { unreferencedBefore: days(1), limit: 500 }),
  );
  expect(after).toEqual([]);
  expect(storage.deleted).toEqual([]);
  expect(await since(sha("a"))).toBeNull();
});

test("a registration waits for a reclaim holding the row and then inserts it again", async () => {
  await insertRow(sha("a"), days(2));
  await holder.query("BEGIN");
  await holder.query("SELECT sha256 FROM albums.archives WHERE sha256=$1 FOR UPDATE", [sha("a")]);
  await holder.query("DELETE FROM albums.archives WHERE sha256=$1", [sha("a")]);
  const registering = database.transaction((tx) => ledger.register(tx, sha("a"), 1));
  await blocked("the registration waits for the reclaim");
  await holder.query("COMMIT");
  await registering;
  expect(await since(sha("a"))).toBeInstanceOf(Date);
});

test("a revision's claim waits for a reclaim holding the row and then fails: the object is gone", async () => {
  await insertRow(sha("a"), days(2));
  await holder.query("BEGIN");
  await holder.query("SELECT sha256 FROM albums.archives WHERE sha256=$1 FOR UPDATE", [sha("a")]);
  await holder.query("DELETE FROM albums.archives WHERE sha256=$1", [sha("a")]);
  const claiming = database.transaction((tx) => ledger.claim(tx, [sha("a")]));
  const outcome = claiming.then(
    () => "claimed",
    (error: Error) => error.message,
  );
  await blocked("the claim waits for the reclaim");
  await holder.query("COMMIT");
  expect(await outcome).toMatch(/missing/);
});
