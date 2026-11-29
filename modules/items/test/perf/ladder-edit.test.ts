// Performance gates of runtime ladder editing (ADR-0023 §4 「运行时编辑」, M5 review S7): saving (L3, timed end to end
// through Fastify: If-Match, checks, snapshot, tombstones, the regrade of every item, deleted ones too, and the audit
// record) and the preview (L5) each take at most 5 seconds on 100 000 items, 10% of them deleted and half of them with
// a source. The ladders have the upper-limit shape — 50 grades × 8 groups × 20 conditions, 2000 values — and most
// items fall through every grade to UNGRADED (the worst case: every condition list is evaluated). The regrade writes
// every row (no `IS DISTINCT FROM` shortcut), so one save is measured. Runs alone in the `perf` layer.
// `ERP4_PERF_ITEMS` shrinks the data set to check the test itself (the gate is only meaningful at 100 000).
import { Writable } from "node:stream";
import { createHttpServer, createLogger, type HttpServer } from "@erp4/platform";
import { defineGame, defineProduct, type GradeDeclaration } from "@erp4/sdk";
import pg from "pg";
import { afterAll, beforeAll, expect, test } from "vitest";
import { LADDER_LIMITS, valuesOf } from "../../domain/ladders.ts";
import { asCli, GAME, type Harness, openHarness } from "../integration/harness.ts";

const ITEMS = Number(process.env.ERP4_PERF_ITEMS ?? 100_000);
const BASES = 1000;
const GATE_MS = 5000;
const STATEMENT_TIMEOUT = "30s";
const HOST = { host: "127.0.0.1:5401", "x-client": "WORKBENCH" };
const LADDER_URL = `/api/games/${GAME}/grade-ladders/card`;

const base = defineProduct({
  id: "base",
  title: "底卡",
  attributes: [
    { name: "name", title: "名称", type: "STRING", required: true, source: "GIVEN", key: true },
    {
      name: "rarity",
      title: "稀有度",
      type: "ENUM",
      enum_values: [
        { value: "N", title: "普通" },
        { value: "R", title: "稀有" },
        { value: "SR", title: "超稀有" },
      ],
      required: false,
      source: "GIVEN",
    },
    { name: "cost", title: "费用", type: "INTEGER", required: false, source: "GIVEN" },
  ],
  title_attribute: "name",
  media: { content: ["image/png"] },
});

const card = defineProduct({
  id: "card",
  title: "卡",
  attributes: [
    { name: "name", title: "名称", type: "STRING", required: true, source: "GIVEN", key: true },
    { name: "cost", title: "费用", type: "INTEGER", required: false, source: "GIVEN" },
    { name: "power", title: "战力", type: "DECIMAL", required: false, source: "MEASURED" },
    { name: "foil", title: "闪卡", type: "BOOLEAN", required: false, source: "GIVEN" },
    {
      name: "rarity",
      title: "稀有度",
      type: "ENUM",
      enum_values: [
        { value: "N", title: "普通" },
        { value: "R", title: "稀有" },
        { value: "SR", title: "超稀有" },
      ],
      required: false,
      source: "GIVEN",
    },
    { name: "tags", title: "标签", type: "LIST", item_type: "STRING", required: false, source: "GIVEN" },
  ],
  title_attribute: "name",
  media: { content: ["image/png"] },
  sources: [{ role: "base", title: "底卡", product: "base", required: false }],
});

const game = defineGame({ id: GAME, title: "卡牌", errorPrefix: "CARDS", products: [card, base], jobs: [] });

/**
 * A ladder of the upper-limit shape. Each group: 15 presence checks on the item's own attributes (they hold for most
 * items), 2 through the source path, then 3 valued conditions (IN 2 + RANGE 2 + EQ 1 = 5 values; 400 groups → 2000).
 * The valued conditions fail for every item except in the very last group, which takes cheap common foil-less cards
 * (about one item in ten); everything else ends UNGRADED after all 400 groups were tried.
 */
function upperLadder(prefix: string): GradeDeclaration[] {
  const own = ["name", "cost", "power", "foil", "rarity"] as const;
  return Array.from({ length: LADDER_LIMITS.grades }, (_, g) => ({
    id: `${prefix}${g}`,
    title: `${prefix}${g}`,
    groups: Array.from({ length: LADDER_LIMITS.groups }, (_, k) => {
      const last = g === LADDER_LIMITS.grades - 1 && k === LADDER_LIMITS.groups - 1;
      return [
        ...Array.from({ length: 15 }, (_, c) => ({ attribute: own[c % own.length] as string, op: "EXISTS" as const })),
        { attribute: "base.rarity", op: "EXISTS" as const },
        { attribute: "base.cost", op: "EXISTS" as const },
        { attribute: "rarity", op: "IN" as const, value: last ? ["N", "R"] : ["SR", "R"] },
        { attribute: "cost", op: "RANGE" as const, value: last ? { min: 0, max: 1 } : { min: 100 + g, max: 200 + k } },
        { attribute: "foil", op: "EQ" as const, value: !last },
      ];
    }),
  }));
}

let h: Harness;
let app: HttpServer;
let parts: ReturnType<Harness["parts"]>;

beforeAll(async () => {
  h = await openHarness({ poolMax: 10 });
  // A statement far past the gate is cut off (a failing gate must not keep PostgreSQL busy for minutes); set before
  // the pool opens its first connection, so every connection of the run has it.
  const admin = new pg.Client({ connectionString: h.testDb.url });
  await admin.connect();
  await admin.query(
    `ALTER DATABASE "${new URL(h.testDb.url).pathname.slice(1)}" SET statement_timeout = '${STATEMENT_TIMEOUT}'`,
  );
  await admin.end();
  parts = h.parts([game]);
  await asCli(() => h.database.transaction((tx) => parts.service.syncGradeLadders(tx, { regrade: true })));
  const pool = h.database.pool;
  await pool.query(
    `INSERT INTO items.items (id, game_id, product_id, attributes, content_sha256, content_size_bytes, media_type,
                              grade, recommended, created_at)
     SELECT gen_random_uuid(), $1, 'base',
            jsonb_build_object('name', 'b' || g, 'rarity', (ARRAY['N', 'R', 'SR'])[1 + g % 3], 'cost', g % 7),
            repeat('b', 64), 1, 'image/png', 'UNGRADED', false, now()
     FROM generate_series(1, $2::int) AS g`,
    [GAME, BASES],
  );
  // Cards: 10% deleted, every second one with a base card as its source.
  await pool.query(
    `INSERT INTO items.items (id, game_id, product_id, attributes, content_sha256, content_size_bytes, media_type,
                              grade, recommended, created_at, deleted_at)
     SELECT gen_random_uuid(), $1, 'card',
            jsonb_build_object(
              'name', 'n' || g,
              'cost', g % 11,
              'power', (g % 97) / 7.0,
              'foil', g % 13 = 0,
              'rarity', (ARRAY['N', 'R', 'SR'])[1 + g % 3],
              'tags', jsonb_build_array('t' || (g % 5))
            ),
            repeat('a', 64), 1, 'image/png', 'UNGRADED', false, now(),
            CASE WHEN g % 10 = 0 THEN now() END
     FROM generate_series(1, $2::int) AS g`,
    [GAME, ITEMS],
  );
  await pool.query(
    `WITH cards AS (SELECT id, row_number() OVER (ORDER BY id) AS n FROM items.items WHERE product_id = 'card'),
          bases AS (SELECT id, row_number() OVER (ORDER BY id) AS n FROM items.items WHERE product_id = 'base')
     INSERT INTO items.item_sources (item_id, role, position, source_item_id)
     SELECT c.id, 'base', 0, b.id FROM cards c JOIN bases b ON b.n = 1 + (c.n % $1::int) WHERE c.n % 2 = 0`,
    [BASES],
  );
  await pool.query("ANALYZE items.items");
  await pool.query("ANALYZE items.item_sources");
  const logger = createLogger({ level: "fatal", destination: new Writable({ write: (_c, _e, done) => done() }) });
  app = await createHttpServer({ logger, errors: parts.deps.errors });
  for (const route of parts.routes) app.route(route);
  await app.ready();
});

afterAll(async () => {
  await app.close();
  await h.close();
});

async function etag(): Promise<string> {
  const response = await app.inject({ method: "GET", url: LADDER_URL, headers: HOST });
  expect(response.statusCode).toBe(200);
  return response.headers.etag as string;
}

async function liveCounts(): Promise<Record<string, number>> {
  const counts = await h.database.transaction((tx) =>
    parts.useCases.count(tx, GAME, { group_by: "GRADE", product_id: "card" }),
  );
  return Object.fromEntries(counts.groups.map((g) => [g.key, g.count]));
}

test("the ladders have the upper-limit shape", () => {
  const ladder = upperLadder("a");
  const conditions = ladder.flatMap((g) => g.groups.flat());
  expect(ladder).toHaveLength(50);
  expect(conditions).toHaveLength(50 * 8 * 20);
  expect(conditions.reduce((sum, c) => sum + valuesOf(c), 0)).toBe(LADDER_LIMITS.values);
});

test(`performance: saving a ladder (L3, end to end) over ${ITEMS} items takes at most 5 seconds`, async () => {
  // A first runtime ladder, so the measured save also buries the 50 grade ids it drops.
  const first = await app.inject({
    method: "PUT",
    url: LADDER_URL,
    headers: { ...HOST, "if-match": await etag() },
    payload: { grades: upperLadder("a") },
  });
  expect(first.statusCode).toBe(200);

  const tag = await etag();
  const started = performance.now();
  const saved = await app.inject({
    method: "PUT",
    url: LADDER_URL,
    headers: { ...HOST, "if-match": tag },
    payload: { grades: upperLadder("b") },
  });
  const elapsed = performance.now() - started;
  console.info(`L3 save over ${ITEMS} items: ${elapsed.toFixed(0)} ms`);
  expect(saved.statusCode).toBe(200);
  expect(saved.json().tombstones).toHaveLength(50);
  const { rows } = await h.database.pool.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM items.items WHERE product_id = 'card' AND grade = 'b49'",
  );
  const counts = await liveCounts();
  expect(counts.UNGRADED ?? 0).toBeGreaterThan(ITEMS * 0.7);
  expect(rows[0]?.n ?? 0).toBeGreaterThan(counts.b49 ?? 0); // deleted items were regraded too
  expect(elapsed).toBeLessThanOrEqual(GATE_MS);
});

test(`performance: previewing a ladder (L5) over ${ITEMS} items takes at most 5 seconds`, async () => {
  const before = await liveCounts();
  const started = performance.now();
  const preview = await app.inject({
    method: "POST",
    url: `${LADDER_URL}:preview`,
    headers: HOST,
    payload: { grades: upperLadder("c"), sample_limit: 50 },
  });
  const elapsed = performance.now() - started;
  console.info(`L5 preview over ${ITEMS} items: ${elapsed.toFixed(0)} ms`);
  expect(preview.statusCode).toBe(200);
  const body = preview.json();
  expect(body.changed_samples).toHaveLength(Math.min(50, before.b49 ?? 0));
  expect(body.grades.find((g: { id: string }) => g.id === "c49")?.after_count).toBe(before.b49);
  expect(body.ungraded).toEqual({ before_count: before.UNGRADED, after_count: before.UNGRADED });
  expect(elapsed).toBeLessThanOrEqual(GATE_MS);
});
