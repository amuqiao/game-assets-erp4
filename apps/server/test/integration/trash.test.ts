// Deletion and the trash on the assembled host (ADR-0020; M5 2B), PostgreSQL + MinIO, Jobs admitted with the engine's
// client only (they stay queued, so their inputs stay held): I8 / I9 with the three kinds of holders and the batch
// order; T1 merged by deletion time; T2 / T3 with the batch order across kinds, generations, sources in the trash,
// cleared cells, purged summaries, regrading what was made from a purged item and the file ledger; races of deletion
// with cell writes and admissions; a purge beside a ladder save without a dead-lock; a batch of 100 timed.
import { randomUUID } from "node:crypto";
import { exampleGame } from "@erp4/game-example/module";
import { runInContext, sha256Hex } from "@erp4/platform";
import { defineGame, defineProduct } from "@erp4/sdk";
import { waitUntil } from "@erp4/testkit/jobs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  type AlbumsHarness,
  call,
  cellsOf,
  createAlbum,
  etagOf,
  GAME,
  openAlbumsHarness,
  place,
  WRITE,
} from "./albums-harness.ts";

// biome-ignore lint/suspicious/noExplicitAny: response bodies are read loosely; their shapes are the OpenAPI's.
type Json = Record<string, any>;

const card = defineProduct({
  id: "card",
  title: "卡",
  attributes: [
    { name: "name", title: "名称", type: "STRING", required: true, source: "GIVEN", key: true },
    {
      name: "rarity",
      title: "稀有度",
      type: "ENUM",
      enum_values: [
        { value: "N", title: "普通" },
        { value: "SR", title: "超稀有" },
      ],
      required: false,
      source: "GIVEN",
    },
  ],
  title_attribute: "name",
  media: { content: ["image/png"] },
  default_grades: [{ id: "top", title: "顶级", groups: [[{ attribute: "rarity", op: "EQ", value: "SR" }]] }],
});

/** A deck led by a card: its grade follows the lead's rarity (a source path), so purging the lead regrades it. */
const deck = defineProduct({
  id: "deck",
  title: "卡组",
  attributes: [{ name: "name", title: "名称", type: "STRING", required: true, source: "GIVEN", key: true }],
  title_attribute: "name",
  media: { content: ["image/png"] },
  sources: [{ role: "lead", title: "主卡", product: "card", required: false }],
  default_grades: [
    { id: "sr_lead", title: "超稀有领衔", groups: [[{ attribute: "lead.rarity", op: "EQ", value: "SR" }]] },
  ],
});

/** A binder cannot do without its cover (ADR-0042 §3): restoring it is refused once the cover was purged. */
const binder = defineProduct({
  id: "binder",
  title: "卡册",
  attributes: [{ name: "name", title: "名称", type: "STRING", required: true, source: "GIVEN", key: true }],
  title_attribute: "name",
  media: { content: ["image/png"] },
  sources: [{ role: "cover", title: "封面", product: "card", required: true, required_on_restore: true }],
});

const vault = defineGame({
  id: GAME,
  title: "书架",
  products: [card, deck, binder],
  jobs: [],
});

let h: AlbumsHarness;

beforeAll(async () => {
  h = await openAlbumsHarness({ client: true, games: [vault, exampleGame] });
});

afterAll(async () => {
  await h?.close();
});

const asCli = <T>(game: string, work: () => Promise<T>) =>
  runInContext({ request_id: randomUUID(), source: "CLI", game_id: game }, work);

/** Creates items with bytes in the ledger (not in storage: nothing here reads them). */
async function make(
  game: string,
  productId: string,
  items: readonly {
    attributes: Record<string, unknown>;
    sources?: { role: string; position: null; item_id: string }[];
  }[],
  mediaType = "image/png",
): Promise<string[]> {
  const full = items.map((item) => {
    const bytes = new TextEncoder().encode(`${productId}-${randomUUID()}`);
    return {
      attributes: item.attributes,
      content: { sha256: sha256Hex(bytes), size_bytes: bytes.byteLength, media_type: mediaType },
      report: null,
      sources: item.sources ?? [],
      recommended: false,
    };
  });
  await h.database.transaction(async (tx) => {
    for (const item of full) await h.items.registerBlob(tx, item.content);
  });
  const ids = await asCli(game, () =>
    h.database.transaction((tx) =>
      h.items.createItems(tx, { game_id: game, product_id: productId, producer_job_id: null, items: full }),
    ),
  );
  return [...ids];
}

const cardOf = async (name: string, rarity: "N" | "SR" = "N") =>
  (await make(GAME, "card", [{ attributes: { name, rarity } }]))[0] as string;
const deckOf = async (name: string, lead: string) =>
  (
    await make(GAME, "deck", [{ attributes: { name }, sources: [{ role: "lead", position: null, item_id: lead }] }])
  )[0] as string;

const remove = (id: string) => call(h, "DELETE", `/items/${id}`);
const batchDelete = (ids: string[]) => call(h, "POST", "/items:batch-delete", { body: { item_ids: ids } });
const item = async (id: string): Promise<Json> => (await call(h, "GET", `/items/${id}`)).body;
const list = async (query = ""): Promise<Json> => (await call(h, "GET", `/trash-entries${query}`)).body;
const restore = (entries: { kind: string; id: string; deletion_generation: number }[]) =>
  call(h, "POST", "/trash-entries:batch-restore", { body: { entries } });
const purge = (entries: { kind: string; id: string; deletion_generation: number }[]) =>
  call(h, "POST", "/trash-entries:batch-purge", { body: { entries } });
const entry = (kind: "ITEM" | "ALBUM", id: string, deletion_generation = 1) => ({ kind, id, deletion_generation });

async function rows<T>(text: string, values: unknown[] = []): Promise<T[]> {
  return (await h.sql.query(text, values)).rows as T[];
}

async function albumWith(name: string, items: readonly string[]): Promise<string> {
  const album = await createAlbum(h, name, [
    { name: "位", requirements: [{ product_id: "card", count: items.length }] },
  ]);
  const cells = await cellsOf(h, album.id);
  const placed = await place(
    h,
    album.id,
    items.map((id, index) => [cells[index]?.id as string, id] as const),
  );
  expect(placed.status).toBe(200);
  return album.id;
}

/** A queued example.notes_write Job (no worker runs) holding a note as its `previous` input. */
async function heldNote(): Promise<{ note: string; job: string }> {
  const [note] = await make(
    "example",
    "note",
    [{ attributes: { title: "原料", lines: 1, mood: "CALM" } }],
    "text/plain",
  );
  const submitted = await h.app.inject({
    method: "POST",
    url: "/api/games/example/jobs",
    headers: WRITE,
    payload: { type: "example.notes_write", params: { title: "接着写", lines: 1, previous: note } },
  });
  expect(submitted.statusCode).toBe(202);
  return { note: note as string, job: submitted.json().id };
}

describe("I8 / I9: deletion refuses held items and lists every holder", () => {
  test("the three holders: a live derived item, an album not deleted, an unfinished Job's input", async () => {
    const lead = await cardOf("领衔");
    const made = await deckOf("卡组甲", lead);
    const placed = await cardOf("入册");
    const album = await albumWith("持有册", [placed]);
    const { note, job } = await heldNote();

    const byDerived = await remove(lead);
    expect(byDerived).toMatchObject({ status: 409, body: { code: "ITEM_HAS_HOLDERS" } });
    expect(byDerived.body.holders).toEqual([{ kind: "ITEM", id: made, name: "卡组甲" }]);
    const byAlbum = await remove(placed);
    expect(byAlbum.body.holders).toEqual([{ kind: "ALBUM", id: album, name: "持有册" }]);
    const byJob = await h.app.inject({ method: "DELETE", url: `/api/games/example/items/${note}`, headers: WRITE });
    expect(byJob.statusCode).toBe(409);
    expect(byJob.json().holders).toEqual([{ kind: "JOB", id: job, name: "写便签" }]);
    // The `delete` action is judged the same way, on rows and details.
    expect((await item(placed)).actions.delete).toMatchObject({ allowed: false, reason_code: "ITEM_HAS_HOLDERS" });

    // A deleted album holds nothing any more.
    expect((await call(h, "DELETE", `/albums/${album}`, { ifMatch: await etagOf(h, album) })).status).toBe(204);
    expect((await remove(placed)).status).toBe(204);
    expect((await remove(placed)).body).toMatchObject({ status: 409, code: "ITEM_DELETED" });
    expect((await remove(randomUUID())).status).toBe(404);
    const [deleted] = await rows<{ deletion_generation: number; deleted: boolean }>(
      "SELECT deletion_generation, deleted_at IS NOT NULL AS deleted FROM items.items WHERE id = $1",
      [placed],
    );
    expect(deleted).toEqual({ deletion_generation: 1, deleted: true });
  });

  test("a batch deletes derived items before their sources and answers per item in request order", async () => {
    const lead = await cardOf("源");
    const made = await deckOf("产物", lead);
    const kept = await cardOf("册里");
    await albumWith("挡住", [kept]);
    const missing = randomUUID();
    const answer = await batchDelete([lead, made, kept, missing, "bad"]);
    expect(answer.status).toBe(207);
    expect((answer.body.results as Json[]).map((r) => [r.id, r.status, r.problem?.code ?? null])).toEqual([
      [lead, 204, null],
      [made, 204, null],
      [kept, 409, "ITEM_HAS_HOLDERS"],
      [missing, 404, "NOT_FOUND"],
      ["bad", 404, "NOT_FOUND"],
    ]);
    // The source deleted though the request named it first: its derived item ran before it.
    const audit = await rows<{ object_id: string }>(
      "SELECT object_id FROM audit.records WHERE action = 'ITEM_DELETE' AND object_id = ANY($1::text[])",
      [[lead, made]],
    );
    expect(audit.map((a) => a.object_id).sort()).toEqual([lead, made].sort());
  });
});

describe("T1: the trash lists every kind merged by deletion time", () => {
  test("filters by kind, title and time; pages the merge; judges restore and purge", async () => {
    const lead = await cardOf("回收源");
    const made = await deckOf("回收产物", lead);
    const album = await createAlbum(h, "回收册", [{ name: "位", requirements: [{ product_id: "card", count: 1 }] }]);
    // The database's clock, not Node's: `deleted_at` is the database's time, and the container's clock can lag the host's.
    const [clock] = await rows<{ now: Date }>("SELECT clock_timestamp() AS now", []);
    const since = (clock as { now: Date }).now.toISOString();
    expect((await batchDelete([made, lead])).status).toBe(207);
    expect((await call(h, "DELETE", `/albums/${album.id}`, { ifMatch: album.etag })).status).toBe(204);

    const recent = await list(`?deleted_at_from=${encodeURIComponent(since)}`);
    expect(recent.total).toBe(3);
    // The two items share their transaction's time: ties by id, the derived item (made later) first.
    expect((recent.items as Json[]).map((e) => [e.kind, e.title])).toEqual([
      ["ALBUM", "回收册"],
      ["ITEM", "回收产物"],
      ["ITEM", "回收源"],
    ]);
    const derived = (recent.items as Json[]).find((e) => e.id === made);
    expect(derived).toMatchObject({
      deletion_generation: 1,
      actions: { restore: { allowed: false, reason_code: "TRASH_SOURCE_MISSING" }, purge: { allowed: true } },
    });
    const oldest = await list(`?deleted_at_from=${encodeURIComponent(since)}&sort=deleted_at&page=2&page_size=2`);
    expect((oldest.items as Json[]).map((e) => e.title)).toEqual(["回收册"]);
    expect(oldest).toMatchObject({ total: 3, page: 2, page_size: 2 });
    expect((await list("?kind=ALBUM&q=回收")).items.map((e: Json) => e.id)).toEqual([album.id]);
    expect((await list("?kind=ITEM&q=回收产")).items.map((e: Json) => e.id)).toEqual([made]);
  });
});

describe("T2: batch restore", () => {
  test("sources before derived items, items before albums; cleared cells listed; a published album comes back a draft", async () => {
    const lead = await cardOf("恢复源");
    const made = await deckOf("恢复产物", lead);
    const kept = await cardOf("留格");
    const lost = await cardOf("失格");
    const albumId = await albumWith("恢复册", [kept, lost]);
    await call(h, "POST", `/albums/${albumId}:publish`, { ifMatch: await etagOf(h, albumId) });
    const revision = (await call(h, "GET", `/albums/${albumId}`)).body.revision as number;
    expect((await call(h, "DELETE", `/albums/${albumId}`, { ifMatch: await etagOf(h, albumId) })).status).toBe(204);
    expect((await batchDelete([made, lead, kept, lost])).body.results.every((r: Json) => r.status === 204)).toBe(true);

    // Album and derived item named first: they still run after what they need.
    const answer = await restore([
      entry("ALBUM", albumId, 1),
      entry("ITEM", made),
      entry("ITEM", kept),
      entry("ITEM", lead),
    ]);
    expect(answer.status).toBe(207);
    const cells = await cellsOf(h, albumId);
    const lostCell = cells.find((c) => c.item === null) as Json;
    expect(answer.body.results).toEqual([
      {
        id: albumId,
        status: 200,
        output: { cleared_cells: [{ slot_id: lostCell.slot_id, cell_id: lostCell.id, item_id: lost }] },
      },
      { id: made, status: 200 },
      { id: kept, status: 200 },
      { id: lead, status: 200 },
    ]);
    const album = (await call(h, "GET", `/albums/${albumId}`)).body;
    expect(album).toMatchObject({ state: "DRAFT", deleted_at: null, revision: revision + 2 });
    expect(cells.map((c) => c.item?.id ?? null).sort()).toEqual([kept, null].sort());
    expect((await item(made)).deleted_at).toBeNull();
    const actions = await rows<{ action: string }>(
      "SELECT action FROM audit.records WHERE object_id = ANY($1::text[]) AND action IN ('ITEM_RESTORE', 'ALBUM_RESTORE')",
      [[albumId, made, kept, lead]],
    );
    expect(actions.map((a) => a.action).sort()).toEqual([
      "ALBUM_RESTORE",
      "ITEM_RESTORE",
      "ITEM_RESTORE",
      "ITEM_RESTORE",
    ]);
  });

  test("per entry: stale generation, not in the trash, source still in the trash, unknown id", async () => {
    const lead = await cardOf("代次源");
    const made = await deckOf("代次产物", lead);
    expect((await batchDelete([made, lead])).status).toBe(207);
    const answer = await restore([entry("ITEM", made), entry("ITEM", lead, 2), entry("ITEM", randomUUID())]);
    expect((answer.body.results as Json[]).map((r) => r.problem?.code)).toEqual([
      "TRASH_SOURCE_MISSING",
      "TRASH_GENERATION_MISMATCH",
      "NOT_FOUND",
    ]);
    expect((await restore([entry("ITEM", lead)])).body.results[0].status).toBe(200);
    expect((await restore([entry("ITEM", lead)])).body.results[0].problem.code).toBe("TRASH_NOT_DELETED");
    // Deleted again: generation 2; the old generation no longer names it.
    expect((await remove(lead)).status).toBe(204);
    expect((await purge([entry("ITEM", lead, 1)])).body.results[0].problem.code).toBe("TRASH_GENERATION_MISMATCH");
  });
});

describe("T3: batch purge", () => {
  test("regrades what was made from it, leaves `{ id, purged }`, marks the file unreferenced; the derived item restores", async () => {
    const lead = await cardOf("清除源", "SR");
    const made = await deckOf("清除产物", lead);
    expect((await item(made)).grade).toBe("sr_lead");
    expect((await batchDelete([made, lead])).status).toBe(207);
    const [sha] = await rows<{ content_sha256: string }>("SELECT content_sha256 FROM items.items WHERE id = $1", [
      lead,
    ]);

    const answer = await purge([entry("ITEM", lead), entry("ITEM", randomUUID())]);
    expect((answer.body.results as Json[]).map((r) => [r.status, r.problem?.code ?? null])).toEqual([
      [204, null],
      [404, "NOT_FOUND"],
    ]);
    expect((await item(made)).grade).toBe("UNGRADED");
    const lineage = (await call(h, "GET", `/items/${made}/lineage`)).body;
    expect(lineage.nodes).toEqual(expect.arrayContaining([{ id: lead, purged: true }]));
    const [ledger] = await rows<{ unreferenced: boolean }>(
      "SELECT unreferenced_since IS NOT NULL AS unreferenced FROM items.blobs WHERE sha256 = $1",
      [sha?.content_sha256],
    );
    expect(ledger).toEqual({ unreferenced: true });
    // Its source is purged, not in the trash: the derived item comes back.
    expect((await list("?kind=ITEM&q=清除产物")).items[0].actions.restore).toEqual({ allowed: true });
    expect((await restore([entry("ITEM", made)])).body.results[0].status).toBe(200);
    const [record] = await rows<{ action: string; object_name: string }>(
      "SELECT action, object_name FROM audit.records WHERE object_id = $1 AND action = 'ITEM_PURGE'",
      [lead],
    );
    expect(record).toEqual({ action: "ITEM_PURGE", object_name: "清除源" });
  });

  test("a source required on restore that was purged refuses the restore with TRASH_SOURCE_PURGED", async () => {
    const cover = await cardOf("必需封面");
    const [made] = await make(GAME, "binder", [
      { attributes: { name: "必需卡册" }, sources: [{ role: "cover", position: null, item_id: cover }] },
    ]);
    expect((await batchDelete([made as string, cover])).status).toBe(207);
    expect((await purge([entry("ITEM", cover)])).body.results[0].status).toBe(204);
    expect((await list("?kind=ITEM&q=必需卡册")).items[0].actions.restore).toMatchObject({
      allowed: false,
      reason_code: "TRASH_SOURCE_PURGED",
    });
    const answer = await restore([entry("ITEM", made as string)]);
    expect(answer.body.results[0]).toMatchObject({ status: 409, problem: { code: "TRASH_SOURCE_PURGED" } });
  });

  test("albums and items in one batch, the source named before its derived item; a held item is refused", async () => {
    const lead = await cardOf("批清源");
    const made = await deckOf("批清产物", lead);
    const inAlbum = await cardOf("批清册件");
    const albumId = await albumWith("批清册", [inAlbum]);
    expect((await call(h, "DELETE", `/albums/${albumId}`, { ifMatch: await etagOf(h, albumId) })).status).toBe(204);
    expect((await batchDelete([made, lead, inAlbum])).status).toBe(207);
    const { note, job } = await heldNote();
    // Arranged straight in SQL: a deleted item that an unfinished Job still holds (normal flows cannot reach it).
    await h.sql.query("UPDATE items.items SET deleted_at = now(), deletion_generation = 1 WHERE id = $1", [note]);

    const answer = await purge([
      entry("ITEM", lead),
      entry("ITEM", inAlbum),
      entry("ALBUM", albumId),
      entry("ITEM", made),
    ]);
    expect((answer.body.results as Json[]).every((r) => r.status === 204)).toBe(true);
    expect(await rows("SELECT 1 FROM albums.albums WHERE id = $1", [albumId])).toEqual([]);
    expect(await rows("SELECT 1 FROM albums.cells WHERE album_id = $1", [albumId])).toEqual([]);

    const held = await h.app.inject({
      method: "POST",
      url: "/api/games/example/trash-entries:batch-purge",
      headers: WRITE,
      payload: { entries: [entry("ITEM", note)] },
    });
    expect(held.json().results[0]).toMatchObject({
      status: 409,
      problem: { code: "ITEM_HAS_HOLDERS", holders: [{ kind: "JOB", id: job, name: "写便签" }] },
    });
  });
});

describe("races", () => {
  test("deleting an item and placing it in an album exclude each other", async () => {
    for (let round = 0; round < 8; round += 1) {
      const target = await cardOf(`竞态${round}`);
      const album = await createAlbum(h, `竞态册${round}`, [
        { name: "位", requirements: [{ product_id: "card", count: 1 }] },
      ]);
      const [cell] = await cellsOf(h, album.id);
      const [deleted, placed] = await Promise.all([remove(target), place(h, album.id, [[cell?.id as string, target]])]);
      // Exactly one wins: placed → the delete sees the album (409); deleted → the placement is refused (409).
      expect(deleted.status === 204).toBe(placed.status === 409);
      expect(placed.status === 200).toBe(deleted.status === 409);
    }
  });

  test("deleting an item and admitting a Job that consumes it exclude each other", async () => {
    for (let round = 0; round < 8; round += 1) {
      const [note] = await make(
        "example",
        "note",
        [{ attributes: { title: `竞${round}`, lines: 1, mood: "CALM" } }],
        "text/plain",
      );
      const [deleted, admitted] = await Promise.all([
        h.app.inject({ method: "DELETE", url: `/api/games/example/items/${note}`, headers: WRITE }),
        h.app.inject({
          method: "POST",
          url: "/api/games/example/jobs",
          headers: WRITE,
          payload: { type: "example.notes_write", params: { title: "接", lines: 1, previous: note } },
        }),
      ]);
      expect(deleted.statusCode === 204).toBe(admitted.statusCode !== 202);
      if (deleted.statusCode === 409) expect(deleted.json().holders[0].kind).toBe("JOB");
      else expect(admitted.json().code).toBe("ITEM_DELETED");
    }
  });

  test("a purge beside a ladder save (ladder FOR UPDATE → items) waits instead of dead-locking", async () => {
    const target = await cardOf("锁序");
    await cardOf("锁序旁");
    expect((await remove(target)).status).toBe(204);
    const saver = new pg.Client({ connectionString: h.testDb.url });
    const monitor = new pg.Client({ connectionString: h.testDb.url });
    await Promise.all([saver.connect(), monitor.connect()]);
    try {
      // What a ladder save does (ADR-0023 §4): the ladder row FOR UPDATE, then every item of the product rewritten.
      await saver.query("BEGIN");
      await saver.query(
        "SELECT revision FROM items.grade_ladders WHERE game_id = $1 AND product_id = 'card' FOR UPDATE",
        [GAME],
      );
      const purging = purge([entry("ITEM", target)]);
      // The purge waits on the ladder row before it locks any item (the old order locked the item first: 40P01).
      await waitUntil(async () => {
        const waiting = await monitor.query(
          "SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
        );
        return waiting.rowCount === 1;
      });
      await saver.query("UPDATE items.items SET grade = grade WHERE game_id = $1 AND product_id = 'card'", [GAME]);
      await saver.query("COMMIT");
      const answer = await purging;
      expect(answer.status).toBe(207);
      expect(answer.body.results[0].status).toBe(204);
    } finally {
      await Promise.all([saver.end(), monitor.end()]);
    }
  });
});

test("a batch of 100: delete, restore and purge, timed", async () => {
  const ids = await make(
    GAME,
    "card",
    Array.from({ length: 100 }, (_, i) => ({ attributes: { name: `百${i}` } })),
  );
  const timed = async <T>(label: string, work: () => Promise<T>): Promise<T> => {
    const started = performance.now();
    const result = await work();
    console.info(`[trash] ${label}: ${Math.round(performance.now() - started)} ms`);
    return result;
  };
  const deleted = await timed("batch-delete 100", () => batchDelete(ids));
  expect((deleted.body.results as Json[]).every((r) => r.status === 204)).toBe(true);
  const restored = await timed("batch-restore 100", () => restore(ids.map((id) => entry("ITEM", id))));
  expect((restored.body.results as Json[]).every((r) => r.status === 200)).toBe(true);
  expect((await batchDelete(ids)).status).toBe(207);
  const purged = await timed("batch-purge 100", () => purge(ids.map((id) => entry("ITEM", id, 2))));
  expect((purged.body.results as Json[]).every((r) => r.status === 204)).toBe(true);
  expect(await rows("SELECT 1 FROM items.items WHERE id = ANY($1::uuid[])", [ids])).toEqual([]);
});
