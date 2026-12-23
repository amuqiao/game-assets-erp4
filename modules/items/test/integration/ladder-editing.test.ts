// Runtime grade ladders end to end on PostgreSQL (ADR-0023 §4 「运行时编辑」, L1–L5 through Fastify): ETag and
// If-Match, saving regrades every item (deleted ones too) with tombstones and an audit record, the code default's ids
// may come back, GRADE_REFERENCED_BY_CURVE, going back to the default, the preview agreeing with the save, a runtime
// ladder the code no longer fits (items PENDING, Jobs refused, the configuration issue, back to normal), and creation
// (ladder FOR SHARE) never interleaving with a save (ladder FOR UPDATE).
import { Writable } from "node:stream";
import type { LeftProduct } from "@erp4/mod-games";
import { createHttpServer, createLogger, type HttpServer } from "@erp4/platform";
import { curveAllocator, defineGame, type GameDeclaration, type GradeDeclaration } from "@erp4/sdk";
import { waitUntil } from "@erp4/testkit/jobs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import {
  asCli,
  boxProduct,
  cardGame,
  cardProduct,
  create,
  DEFAULT_GRADES,
  deckProduct,
  fileOf,
  GAME,
  type Harness,
  openHarness,
} from "./harness.ts";

const HOST = { host: "127.0.0.1:5401" };
const LADDERS = `/api/games/${GAME}/grade-ladders`;

let h: Harness;
let monitor: pg.Client;
const apps: HttpServer[] = [];

beforeAll(async () => {
  h = await openHarness({ poolMax: 10 });
  monitor = new pg.Client({ connectionString: h.testDb.url });
  await monitor.connect();
});
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});
afterAll(async () => {
  await monitor.end();
  await h.close();
});

type Parts = ReturnType<Harness["parts"]>;

const sync = (parts: Parts) =>
  asCli(() => h.database.transaction((tx) => parts.service.syncGradeLadders(tx, { regrade: true })));

async function serve(parts: Parts): Promise<HttpServer> {
  const logger = createLogger({ level: "fatal", destination: new Writable({ write: (_c, _e, done) => done() }) });
  const app = await createHttpServer({ logger, errors: parts.deps.errors });
  for (const route of parts.routes) app.route(route);
  await app.ready();
  apps.push(app);
  return app;
}

const write = (app: HttpServer, method: "PUT" | "DELETE" | "POST", url: string, payload?: unknown, ifMatch?: string) =>
  app.inject({
    method,
    url,
    headers: { ...HOST, "x-client": "WORKBENCH", ...(ifMatch === undefined ? {} : { "if-match": ifMatch }) },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
const read = (app: HttpServer, url: string) => app.inject({ method: "GET", url, headers: HOST });

async function etagOf(app: HttpServer, product = "card"): Promise<string> {
  const response = await read(app, `${LADDERS}/${product}`);
  expect(response.statusCode).toBe(200);
  return response.headers.etag as string;
}

async function gradesOf(parts: Parts, ids: readonly string[]): Promise<string[]> {
  return Promise.all(
    ids.map(async (id) => (await h.database.transaction((tx) => parts.useCases.get(tx, GAME, id))).grade),
  );
}

async function countsOf(parts: Parts): Promise<Record<string, number>> {
  const counts = await h.database.transaction((tx) =>
    parts.useCases.count(tx, GAME, { group_by: "GRADE", product_id: "card" }),
  );
  return Object.fromEntries(counts.groups.map((g) => [g.key, g.count]));
}

const resetDatabase = async () => {
  await monitor.query("DELETE FROM items.item_sources");
  await monitor.query("DELETE FROM items.items");
  await monitor.query("DELETE FROM items.grade_ladders");
  await monitor.query("DELETE FROM audit.records");
};

const CHEAP: GradeDeclaration = {
  id: "cheap",
  title: "便宜",
  groups: [[{ attribute: "cost", op: "RANGE", value: { max: 2 } }]],
};
/** Declarations as a request body carries them (plain mutable data). */
const requestOf = (grades: readonly GradeDeclaration[]) =>
  JSON.parse(JSON.stringify(grades)) as Parameters<Parts["useCases"]["saveLadder"]>[3]["grades"];
const NOTED: GradeDeclaration = { id: "noted", title: "有备注", groups: [[{ attribute: "note", op: "EXISTS" }]] };

test("L2 → L3: If-Match required and checked; the save regrades deleted items too, buries ids, audits, new ETag", async () => {
  await resetDatabase();
  const parts = h.parts();
  await sync(parts);
  const app = await serve(parts);
  const [sr, cheap, pricey] = await create(h, parts, "card", [
    { attributes: { name: "sr", rarity: "SR", cost: 9 } },
    { attributes: { name: "cheap", cost: 1 } },
    { attributes: { name: "pricey", cost: 7 } },
  ]);
  await monitor.query("UPDATE items.items SET deleted_at = now() WHERE id = $1", [cheap]);
  expect(await gradesOf(parts, [sr, cheap, pricey] as string[])).toEqual(["epic", "UNGRADED", "rare"]);

  const tag = await etagOf(app);
  const body = { grades: [CHEAP, DEFAULT_GRADES[1]] };
  expect((await write(app, "PUT", `${LADDERS}/card`, body)).json()).toMatchObject({ code: "PRECONDITION_REQUIRED" });
  expect((await write(app, "PUT", `${LADDERS}/card`, body, '"stale"')).statusCode).toBe(412);

  const saved = await write(app, "PUT", `${LADDERS}/card`, body, tag);
  expect(saved.statusCode).toBe(200);
  expect(saved.json()).toMatchObject({
    source: "RUNTIME",
    revision: 1,
    grades: [{ id: "cheap" }, { id: "rare" }],
    code_default: [{ id: "epic" }, { id: "rare" }],
    // "epic" left the ladder but is a code default id: it never becomes a tombstone.
    tombstones: [],
    actions: { save: { allowed: true }, reset: { allowed: true } },
  });
  expect(saved.json().updated_at).not.toBeNull();
  const newTag = saved.headers.etag as string;
  expect(newTag).not.toBe(tag);
  expect(await etagOf(app)).toBe(newTag);
  // The deleted item was regraded as well.
  expect(await gradesOf(parts, [sr, cheap, pricey] as string[])).toEqual(["rare", "cheap", "rare"]);
  // The old tag is stale now.
  expect((await write(app, "PUT", `${LADDERS}/card`, body, tag)).statusCode).toBe(412);

  // Removing a runtime-only id buries it; it cannot come back, the code default's "epic" can.
  const third = await write(app, "PUT", `${LADDERS}/card`, { grades: [DEFAULT_GRADES[0], DEFAULT_GRADES[1]] }, newTag);
  expect(third.json()).toMatchObject({ grades: [{ id: "epic" }, { id: "rare" }], tombstones: ["cheap"] });
  const reuse = await write(app, "PUT", `${LADDERS}/card`, { grades: [CHEAP] }, third.headers.etag as string);
  expect(reuse.statusCode).toBe(422);
  expect(reuse.json()).toMatchObject({ code: "GRADE_ID_TOMBSTONED", errors: [{ pointer: "/grades/0/id" }] });
  const tried = await write(app, "POST", `${LADDERS}/card:preview`, { grades: requestOf([CHEAP]) });
  expect(tried.json()).toMatchObject({ code: "GRADE_ID_TOMBSTONED" });

  const { rows } = await monitor.query<{ action: string; object_kind: string; object_id: string; before: unknown }>(
    "SELECT action, object_kind, object_id, before FROM audit.records WHERE action LIKE 'GRADE_LADDER_%' ORDER BY created_at, id",
  );
  expect(rows.map((r) => [r.action, r.object_kind, r.object_id])).toEqual([
    ["GRADE_LADDER_SAVE", "GRADE_LADDER", "card"],
    ["GRADE_LADDER_SAVE", "GRADE_LADDER", "card"],
  ]);
  expect(rows[0]?.before).toMatchObject({ source: "CODE", grades: [{ id: "epic" }, { id: "rare" }], tombstones: [] });
});

test("L3 rejects reserved ids, limits, conditions that do not fit (with pointers) and a deactivated product", async () => {
  await resetDatabase();
  const parts = h.parts();
  await sync(parts);
  const app = await serve(parts);
  const tag = await etagOf(app);
  const put = (grades: unknown) => write(app, "PUT", `${LADDERS}/card`, { grades }, tag);
  expect((await put([{ id: "PENDING", title: "x", groups: [[]] }])).json()).toMatchObject({
    code: "GRADE_ID_RESERVED",
    errors: [{ pointer: "/grades/0/id" }],
  });
  const tooMany = Array.from({ length: 51 }, (_, i) => ({ id: `g${i}`, title: "x", groups: [[]] }));
  expect((await put(tooMany)).json()).toMatchObject({ code: "GRADE_LIMIT_EXCEEDED" });
  const invalid = await put([
    { id: "ok", title: "x", groups: [[{ attribute: "cost", op: "EQ", value: 1 }]] },
    {
      id: "bad",
      title: "x",
      groups: [
        [
          { attribute: "cost", op: "EXISTS" },
          { attribute: "nope", op: "EXISTS" },
        ],
      ],
    },
  ]);
  expect(invalid.json()).toMatchObject({
    code: "GRADE_LADDER_INVALID",
    errors: [{ pointer: "/grades/1/groups/0/1/attribute", code: "UNKNOWN_ATTRIBUTE" }],
  });
  // Nothing was written by the refused saves.
  expect(await etagOf(app)).toBe(tag);

  // A product that left the code keeps its row and items; its ladder can be read, not saved or tried.
  h.deactivated.push(gone);
  try {
    await monitor.query(
      `INSERT INTO items.grade_ladders (game_id, product_id, source, grades, digest, code_digest, revision)
       VALUES ($1, 'gone', 'NONE', '[]', 'd', 'd', 0)`,
      [GAME],
    );
    const goneLadder = await read(app, `${LADDERS}/gone`);
    expect(goneLadder.json()).toMatchObject({
      source: "NONE",
      code_default: null,
      actions: { save: { allowed: false, reason_code: "PRODUCT_FROZEN" } },
    });
    const refused = await write(app, "PUT", `${LADDERS}/gone`, { grades: [] }, goneLadder.headers.etag as string);
    expect(refused.json()).toMatchObject({ code: "PRODUCT_FROZEN", status: 422 });
    expect((await write(app, "POST", `${LADDERS}/gone:preview`, { grades: [] })).json()).toMatchObject({
      code: "PRODUCT_FROZEN",
    });
  } finally {
    h.deactivated.length = 0;
  }
  expect((await read(app, `${LADDERS}/nope`)).statusCode).toBe(404);
});

/** A product the fake games service reports as deactivated. */
const gone: LeftProduct = {
  default_grades: null,
  id: "gone",
  title_attribute: "name",
  attributes: [{ name: "name", type: "STRING", item_type: null, constraints: {}, enum_values: null, required: true }],
  media: { content: ["image/png"], report: null },
  sources: [],
};

test("GRADE_REFERENCED_BY_CURVE: a ladder must keep the grades an allocator's curve names", async () => {
  await resetDatabase();
  const base = cardGame();
  const game: GameDeclaration = defineGame({
    id: GAME,
    title: base.title,
    products: [cardProduct(), deckProduct, boxProduct],
    jobs: [],
    allocators: [
      curveAllocator({
        id: "by_grade",
        title: "按档位",
        description: "曲线",
        curve: { product: "card", initial: [{ key: "a", match: { grade: "epic" } }], cycle: [] },
      }),
    ],
  });
  const parts = h.parts([game]);
  await sync(parts);
  const app = await serve(parts);
  const tag = await etagOf(app);
  const missing = await write(app, "PUT", `${LADDERS}/card`, { grades: [DEFAULT_GRADES[1]] }, tag);
  expect(missing.statusCode).toBe(422);
  expect(missing.json()).toMatchObject({ code: "GRADE_REFERENCED_BY_CURVE" });
  expect(missing.json().detail).toContain("epic");
  expect((await write(app, "POST", `${LADDERS}/card:preview`, { grades: [] })).json()).toMatchObject({
    code: "GRADE_REFERENCED_BY_CURVE",
  });
  const kept = await write(app, "PUT", `${LADDERS}/card`, { grades: [DEFAULT_GRADES[0], CHEAP] }, tag);
  expect(kept.statusCode).toBe(200);
});

test("L4 goes back to the code default (buries runtime ids, regrades); without an override it is 409; L1 lists", async () => {
  await resetDatabase();
  const parts = h.parts();
  await sync(parts);
  const app = await serve(parts);
  const [cheap] = await create(h, parts, "card", [{ attributes: { name: "cheap", cost: 1, rarity: "SR" } }]);
  const notOverridden = await write(app, "DELETE", `${LADDERS}/card`, undefined, await etagOf(app));
  expect(notOverridden.statusCode).toBe(409);
  expect(notOverridden.json()).toMatchObject({ code: "GRADE_LADDER_NOT_OVERRIDDEN" });

  const saved = await write(app, "PUT", `${LADDERS}/card`, { grades: [CHEAP] }, await etagOf(app));
  expect(await gradesOf(parts, [cheap as string])).toEqual(["cheap"]);
  const listed = await read(app, `${LADDERS}?source=RUNTIME`);
  expect(listed.json()).toMatchObject({ items: [{ product_id: "card", source: "RUNTIME" }], total: 1 });
  expect((await read(app, LADDERS)).json()).toMatchObject({
    items: [{ product_id: "box" }, { product_id: "card" }, { product_id: "deck", source: "NONE" }],
    total: 3,
  });

  expect((await write(app, "DELETE", `${LADDERS}/card`)).statusCode).toBe(428);
  const reset = await write(app, "DELETE", `${LADDERS}/card`, undefined, saved.headers.etag as string);
  expect(reset.statusCode).toBe(200);
  expect(reset.json()).toMatchObject({
    source: "CODE",
    grades: [{ id: "epic" }, { id: "rare" }],
    tombstones: ["cheap"],
    actions: { reset: { allowed: false, reason_code: "GRADE_LADDER_NOT_OVERRIDDEN" } },
  });
  expect(reset.headers.etag).toBe(await etagOf(app));
  expect(await gradesOf(parts, [cheap as string])).toEqual(["epic"]);
  const { rows } = await monitor.query("SELECT action FROM audit.records WHERE action = 'GRADE_LADDER_RESET'");
  expect(rows).toHaveLength(1);
});

test("L5 counts live items before and after and samples changes; saving the same ladder gives those counts", async () => {
  await resetDatabase();
  const parts = h.parts();
  await sync(parts);
  const app = await serve(parts);
  const ids = await create(h, parts, "card", [
    { attributes: { name: "a", rarity: "SR", cost: 1 } },
    { attributes: { name: "b", cost: 1 } },
    { attributes: { name: "c", cost: 6 } },
    { attributes: { name: "d", cost: 4 } },
    { attributes: { name: "e", cost: 2 } },
  ]);
  await monitor.query("UPDATE items.items SET deleted_at = now() WHERE id = $1", [ids[4]]);
  const grades = [CHEAP, DEFAULT_GRADES[1]];
  const preview = await write(app, "POST", `${LADDERS}/card:preview`, { grades, sample_limit: 2 });
  expect(preview.statusCode).toBe(200);
  const body = preview.json();
  expect(body.grades).toEqual([
    { id: "cheap", before_count: 0, after_count: 2 },
    { id: "rare", before_count: 1, after_count: 1 },
    { id: "epic", before_count: 1, after_count: 0 },
  ]);
  expect(body.ungraded).toEqual({ before_count: 2, after_count: 1 });
  // a: epic → cheap, b: UNGRADED → cheap (by id, newest first; two at most).
  const sampled = body.changed_samples.map((s: { item: { id: string } }) => s.item.id);
  expect(sampled).toEqual([ids[0], ids[1]].sort().reverse());
  expect(body.changed_samples).toContainEqual(
    expect.objectContaining({ before: "UNGRADED", after: "cheap", item: expect.objectContaining({ title: "b" }) }),
  );
  expect(body.changed_samples).toContainEqual(
    expect.objectContaining({ before: "epic", after: "cheap", item: expect.objectContaining({ title: "a" }) }),
  );
  // The preview wrote nothing.
  expect(await countsOf(parts)).toEqual({ epic: 1, rare: 1, UNGRADED: 2 });

  await write(app, "PUT", `${LADDERS}/card`, { grades }, await etagOf(app));
  const after = await countsOf(parts);
  for (const g of body.grades) expect(after[g.id] ?? 0).toBe(g.after_count);
  expect(after.UNGRADED ?? 0).toBe(body.ungraded.after_count);
});

test("a runtime ladder the code no longer fits: items PENDING, Jobs refused, a configuration issue; fixing it regrades", async () => {
  await resetDatabase();
  const parts = h.parts();
  await sync(parts);
  const app = await serve(parts);
  const [noted, plain] = await create(h, parts, "card", [
    { attributes: { name: "noted", note: "hi" } },
    { attributes: { name: "plain" } },
  ]);
  await monitor.query("UPDATE items.items SET deleted_at = now() WHERE id = $1", [plain]);
  await write(app, "PUT", `${LADDERS}/card`, { grades: [NOTED] }, await etagOf(app));
  expect(await gradesOf(parts, [noted, plain] as string[])).toEqual(["noted", "UNGRADED"]);
  const before = await etagOf(app);

  // The code drops `note`: the api start marks the ladder invalid and every item (deleted too) PENDING.
  const withoutNote = defineGame({
    ...cardGame(),
    products: [
      { ...cardProduct(), attributes: cardProduct().attributes.filter((a) => a.name !== "note") },
      deckProduct,
      boxProduct,
    ],
  });
  const changed = h.parts([withoutNote]);
  expect(await sync(changed)).toEqual({ created: [], regraded: [{ product: "cards/card", items: 2 }] });
  expect(await gradesOf(changed, [noted, plain] as string[])).toEqual(["PENDING", "PENDING"]);
  const { rows } = await monitor.query("SELECT invalid FROM items.grade_ladders WHERE product_id = 'card'");
  expect(rows).toEqual([{ invalid: true }]);
  const changedApp = await serve(changed);
  expect(await etagOf(changedApp)).not.toBe(before);
  // New items wait too; a Job with a target grade of the product is refused.
  const [fresh] = await create(h, changed, "card", [{ attributes: { name: "fresh" } }]);
  expect(await gradesOf(changed, [fresh as string])).toEqual(["PENDING"]);
  await expect(
    h.database.transaction((tx) => changed.service.gradeLadderSnapshot(tx, GAME, "card")),
  ).rejects.toMatchObject({ code: "GRADE_LADDER_PENDING" });
  const issues = await h.database.transaction((tx) => changed.configChecker.check(tx, GAME));
  expect(issues).toHaveLength(1);
  expect(issues[0]).toMatchObject({ object: { kind: "GRADE_LADDER", id: "card" } });
  expect(issues[0]?.detail).toContain("note");
  // A second start changes nothing.
  expect(await sync(changed)).toEqual({ created: [], regraded: [] });

  // Going back to the default fixes it: valid, regraded, no issue.
  const reset = await write(changedApp, "DELETE", `${LADDERS}/card`, undefined, await etagOf(changedApp));
  expect(reset.statusCode).toBe(200);
  expect(await gradesOf(changed, [noted, plain, fresh] as string[])).toEqual(["UNGRADED", "UNGRADED", "UNGRADED"]);
  expect(await h.database.transaction((tx) => changed.configChecker.check(tx, GAME))).toEqual([]);

  // The reset buried "noted"; the other way back: the code brings `note` back while a runtime ladder needing it is
  // invalid → valid again.
  const again = { ...NOTED, id: "noted_again" };
  expect((await write(app, "PUT", `${LADDERS}/card`, { grades: [NOTED] }, await etagOf(app))).json()).toMatchObject({
    code: "GRADE_ID_TOMBSTONED",
  });
  expect((await write(app, "PUT", `${LADDERS}/card`, { grades: [again] }, await etagOf(app))).statusCode).toBe(200);
  await sync(changed);
  expect(await gradesOf(changed, [noted] as string[])).toEqual(["PENDING"]);
  expect(await sync(parts)).toEqual({ created: [], regraded: [{ product: "cards/card", items: 3 }] });
  expect(await gradesOf(parts, [noted, plain] as string[])).toEqual(["noted_again", "UNGRADED"]);
  expect(await h.database.transaction((tx) => parts.configChecker.check(tx, GAME))).toEqual([]);
});

/** Waits until some session of this database waits for a lock. */
const blocked = (what: string) =>
  waitUntil(
    async () => {
      const { rows } = await monitor.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
      );
      return (rows[0]?.n ?? 0) > 0;
    },
    10_000,
    what,
  );

function gate() {
  let release: () => void = () => {};
  const opened = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { opened, release };
}

test("creation (ladder FOR SHARE) and a save (FOR UPDATE) never interleave: whichever is second waits", async () => {
  await resetDatabase();
  const parts = h.parts();
  await sync(parts);

  // Creation first: the save waits, then regrades the new item with its rules.
  const first = gate();
  const creating = asCli(() =>
    h.database.transaction(async (tx) => {
      const ids = await parts.service.createItems(tx, {
        game_id: GAME,
        product_id: "card",
        producer_job_id: null,
        items: [
          {
            attributes: { name: "early", cost: 1 },
            content: await registered("early"),
            report: null,
            sources: [],
            recommended: false,
          },
        ],
      });
      await first.opened;
      return ids;
    }),
  );
  await waitUntil(
    async () => {
      const { rows } = await monitor.query(
        "SELECT 1 FROM items.grade_ladders WHERE product_id = 'card' FOR UPDATE SKIP LOCKED",
      );
      return rows.length === 0;
    },
    10_000,
    "creation holds the ladder row",
  );
  const tag = (await h.database.transaction((tx) => parts.useCases.ladder(tx, GAME, "card"))).etag;
  const saving = asCli(() =>
    h.database.transaction((tx) =>
      parts.useCases.saveLadder(tx, GAME, "card", { ifMatch: tag, grades: requestOf([CHEAP]) }),
    ),
  );
  await blocked("the save waits for the creation");
  first.release();
  const [early] = await creating;
  await saving;
  expect(await gradesOf(parts, [early as string])).toEqual(["cheap"]);

  // Save first: the creation waits and grades with the saved rules.
  const second = gate();
  const tag2 = (await h.database.transaction((tx) => parts.useCases.ladder(tx, GAME, "card"))).etag;
  const content = await registered("late");
  const saving2 = asCli(() =>
    h.database.transaction(async (tx) => {
      await parts.useCases.saveLadder(tx, GAME, "card", { ifMatch: tag2, grades: requestOf([CHEAP, NOTED]) });
      await second.opened;
    }),
  );
  await waitUntil(
    async () => {
      const { rows } = await monitor.query(
        "SELECT 1 FROM items.grade_ladders WHERE product_id = 'card' FOR SHARE SKIP LOCKED",
      );
      return rows.length === 0;
    },
    10_000,
    "the save holds the ladder row",
  );
  const creating2 = asCli(() =>
    h.database.transaction((tx) =>
      parts.service.createItems(tx, {
        game_id: GAME,
        product_id: "card",
        producer_job_id: null,
        items: [{ attributes: { name: "late", note: "n" }, content, report: null, sources: [], recommended: false }],
      }),
    ),
  );
  await blocked("the creation waits for the save");
  second.release();
  await saving2;
  const [late] = await creating2;
  expect(await gradesOf(parts, [late as string])).toEqual(["noted"]);

  async function registered(text: string) {
    const file = fileOf(`${text}-${Date.now()}`);
    await h.database.transaction((tx) => parts.service.registerBlob(tx, file));
    return file;
  }
});

test("an ungraded product refuses ladder editing through the same API", async () => {
  await resetDatabase();
  const parts = h.parts([cardGame([])]);
  await sync(parts);
  const app = await serve(parts);
  const head = await read(app, `${LADDERS}/card`);
  expect(head.json()).toMatchObject({
    source: "NONE",
    actions: { save: { allowed: false, reason_code: "GRADE_NOT_ENABLED" } },
  });
  const response = await app.inject({
    method: "PUT",
    url: `${LADDERS}/card`,
    headers: { ...HOST, "x-client": "CLI", "if-match": head.headers.etag as string },
    payload: { grades: [{ id: "all", title: "全部", groups: [[]] }] },
  });
  expect(response.statusCode).toBe(422);
  expect(response.json()).toMatchObject({ code: "GRADE_NOT_ENABLED" });
});
