// Races resolved by row locks (ADR-0012 §2, ADR-0023 §4, ADR-0018 §1/§4): admission's lockAlive against a deletion,
// item creation against a ladder rewrite, and the ledger's reclaim against registration and creation. A holder session
// keeps the conflicting lock open; a monitor session waits until the other side is blocked on it (no sleeping).
import { blobKey, sha256Hex } from "@erp4/platform";
import { waitUntil } from "@erp4/testkit/jobs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import { reclaimBlobs } from "../../application/reclaim-blobs.ts";
import { asCli, create, fileOf, GAME, type Harness, openHarness } from "./harness.ts";

let h: Harness;
let parts: ReturnType<Harness["parts"]>;
let holder: pg.Client;
let monitor: pg.Client;

beforeAll(async () => {
  h = await openHarness();
  parts = h.parts();
  await asCli(() => h.database.transaction((tx) => parts.service.syncGradeLadders(tx, { regrade: true })));
});
afterAll(() => h.close());

beforeEach(async () => {
  holder = new pg.Client({ connectionString: h.testDb.url });
  monitor = new pg.Client({ connectionString: h.testDb.url });
  await Promise.all([holder.connect(), monitor.connect()]);
});
afterEach(async () => {
  await Promise.all([holder.end(), monitor.end()]);
});

/** Sessions of this database currently waiting for a lock. */
async function waiting(): Promise<number> {
  const { rows } = await monitor.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
  );
  return rows[0]?.n ?? 0;
}
const blocked = (what: string, n = 1) => waitUntil(async () => (await waiting()) === n, 10_000, what);

test("lockAlive waits for a deletion holding the row and then leaves the deleted item out", async () => {
  const [item] = await create(h, parts, "card", [{ attributes: { name: "doomed" } }]);
  await holder.query("BEGIN");
  await holder.query("SELECT id FROM items.items WHERE id = $1 FOR UPDATE", [item]);
  await holder.query("UPDATE items.items SET deleted_at = now(), deletion_generation = 1 WHERE id = $1", [item]);
  const locked = h.database.transaction((tx) => parts.service.lockAlive(tx, GAME, [item as string]));
  await blocked("lockAlive waits for the deletion");
  await holder.query("COMMIT");
  expect(await locked).toEqual([]);
});

test("a deletion waits while admission holds the item FOR SHARE", async () => {
  const [item] = await create(h, parts, "card", [{ attributes: { name: "held" } }]);
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const admission = h.database.transaction(async (tx) => {
    const alive = await parts.service.lockAlive(tx, GAME, [item as string]);
    await gate;
    return alive;
  });
  await waitUntil(
    async () => {
      const { rows } = await monitor.query(
        "SELECT 1 FROM pg_locks l JOIN pg_stat_activity a USING (pid) WHERE a.datname = current_database() AND l.mode = 'RowShareLock'",
      );
      return rows.length > 0;
    },
    10_000,
    "admission holds its share lock",
  );
  await holder.query("BEGIN");
  const deletion = holder.query("SELECT id FROM items.items WHERE id = $1 FOR UPDATE", [item]);
  await blocked("the deletion waits for admission");
  release();
  expect(await admission).toEqual([{ id: item, product_id: "card" }]);
  await deletion;
  await holder.query("ROLLBACK");
});

test("item creation waits for a ladder rewrite and grades with the new rules", async () => {
  await holder.query("BEGIN");
  await holder.query("SELECT 1 FROM items.grade_ladders WHERE game_id = $1 AND product_id = 'card' FOR UPDATE", [GAME]);
  await holder.query(
    `UPDATE items.grade_ladders SET grades = $2::jsonb, digest = 'rewritten', revision = revision + 1
     WHERE game_id = $1 AND product_id = 'card'`,
    [GAME, JSON.stringify([{ id: "named", title: "有名", groups: [[{ attribute: "name", op: "EXISTS" }]] }])],
  );
  const created = create(h, parts, "card", [{ attributes: { name: "racer", rarity: "SR" } }]);
  await blocked("creation waits for the ladder row");
  await holder.query("COMMIT");
  const [id] = await created;
  const [row] = (
    await h.database.transaction((tx) => parts.useCases.search(tx, GAME, { id: [id as string], page: 1, page_size: 1 }))
  ).items;
  // Under the old rules it would be "epic"; it committed after the rewrite, so it has the new rules' grade.
  expect(row?.grade).toBe("named");
  // Restore the code default for the other tests.
  await asCli(() => h.database.transaction((tx) => parts.service.syncGradeLadders(tx, { regrade: true })));
});

test("reclaim first: a registration waits, then re-inserts the row and the object is written back", async () => {
  const bytes = new TextEncoder().encode("reclaim-then-register");
  const ref = await h.storage.putBlob(bytes, "image/png");
  await h.database.transaction((tx) => parts.service.registerBlob(tx, ref));
  await monitor.query("UPDATE items.blobs SET unreferenced_since = now() - interval '40 days' WHERE sha256 = $1", [
    ref.sha256,
  ]);
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const reclaim = h.database.transaction(async (tx) => {
    const removed = await reclaimBlobs(
      tx,
      { ledger: parts.ledger, storage: h.storage },
      { unreferencedBefore: new Date(Date.now() - 30 * 86_400_000), limit: 10 },
    );
    await gate;
    return removed;
  });
  await waitUntil(async () => (await h.storage.openStream(blobKey(ref.sha256))) === null, 10_000, "object deleted");
  const register = h.database.transaction((tx) => parts.service.registerBlob(tx, ref));
  await blocked("registration waits for the reclaim");
  release();
  expect(await reclaim).toEqual([ref.sha256]);
  await register;
  const { rows } = await monitor.query<{ unreferenced: boolean }>(
    "SELECT unreferenced_since IS NOT NULL AS unreferenced FROM items.blobs WHERE sha256 = $1",
    [ref.sha256],
  );
  expect(rows).toEqual([{ unreferenced: true }]);
  // Registered after the reclaim: the step now writes the object again.
  await parts.service.putBlob(bytes, "image/png");
  expect(await h.storage.readBytes(blobKey(ref.sha256))).toEqual(bytes);
});

test("registration first: a reclaim skips the locked row, and the refreshed time keeps it", async () => {
  const ref = fileOf("register-then-reclaim");
  await h.database.transaction((tx) => parts.service.registerBlob(tx, ref));
  await monitor.query("UPDATE items.blobs SET unreferenced_since = now() - interval '40 days' WHERE sha256 = $1", [
    ref.sha256,
  ]);
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const register = h.database.transaction(async (tx) => {
    await parts.service.registerBlob(tx, ref);
    await gate;
  });
  await waitUntil(
    async () => {
      const { rows } = await monitor.query("SELECT 1 FROM items.blobs WHERE sha256 = $1 FOR UPDATE SKIP LOCKED", [
        ref.sha256,
      ]);
      return rows.length === 0;
    },
    10_000,
    "registration holds the row",
  );
  const cutoff = { unreferencedBefore: new Date(Date.now() - 30 * 86_400_000), limit: 10 };
  const skipped = await h.database.transaction((tx) =>
    reclaimBlobs(tx, { ledger: parts.ledger, storage: h.storage }, cutoff),
  );
  expect(skipped).not.toContain(ref.sha256);
  release();
  await register;
  const after = await h.database.transaction((tx) =>
    reclaimBlobs(tx, { ledger: parts.ledger, storage: h.storage }, cutoff),
  );
  expect(after).not.toContain(ref.sha256);
});

test("creation waits for a reclaim of its file and fails with ITEM_CONTENT_MISSING, writing nothing", async () => {
  const bytes = new TextEncoder().encode("reclaimed-under-creation");
  const ref = { sha256: sha256Hex(bytes), size_bytes: bytes.byteLength, media_type: "image/png" };
  await h.database.transaction((tx) => parts.service.registerBlob(tx, ref));
  await holder.query("BEGIN");
  await holder.query("SELECT sha256 FROM items.blobs WHERE sha256 = $1 FOR UPDATE", [ref.sha256]);
  const created = asCli(() =>
    h.database.transaction((tx) =>
      parts.service.createItems(tx, {
        game_id: GAME,
        product_id: "card",
        producer_job_id: null,
        items: [{ attributes: { name: "orphan" }, content: ref, report: null, sources: [], recommended: false }],
      }),
    ),
  );
  await blocked("creation waits for the reclaim");
  await holder.query("DELETE FROM items.blobs WHERE sha256 = $1", [ref.sha256]);
  await holder.query("COMMIT");
  await expect(created).rejects.toMatchObject({ code: "ITEM_CONTENT_MISSING" });
  const { rows } = await monitor.query("SELECT 1 FROM items.items WHERE attributes ->> 'name' = 'orphan'");
  expect(rows).toEqual([]);
});

test("a referenced file stays referenced when registered again", async () => {
  const [id] = await create(h, parts, "card", [{ attributes: { name: "ref" } }]);
  const { rows } = await monitor.query<{ sha: string }>("SELECT content_sha256 AS sha FROM items.items WHERE id = $1", [
    id,
  ]);
  const sha = rows[0]?.sha as string;
  await h.database.transaction((tx) => parts.service.registerBlob(tx, { sha256: sha, size_bytes: 1 }));
  const ledger = await monitor.query("SELECT unreferenced_since FROM items.blobs WHERE sha256 = $1", [sha]);
  expect(ledger.rows).toEqual([{ unreferenced_since: null }]);
});
