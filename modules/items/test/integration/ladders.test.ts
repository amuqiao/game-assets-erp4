// The start-up ladder sync (ADR-0023 §4): every declared product gets a row (worker and api alike); only the api
// regrades, and only when the code default's digest changed; concurrent starts regrade once. Performance gate: one
// UPDATE … CASE regrades 100 000 items within 5 seconds.
import { afterAll, beforeAll, expect, test } from "vitest";
import { asCli, cardGame, create, DEFAULT_GRADES, GAME, type Harness, openHarness } from "./harness.ts";

let h: Harness;

beforeAll(async () => {
  h = await openHarness({ poolMax: 10 });
});
afterAll(() => h.close());

const sync = (parts: ReturnType<Harness["parts"]>, regrade: boolean) =>
  asCli(() => h.database.transaction((tx) => parts.service.syncGradeLadders(tx, { regrade })));
const ladderRow = async (product: string) => {
  const result = await h.database.pool.query<{ source: string; revision: string; digest: string }>(
    "SELECT source, revision, digest FROM items.grade_ladders WHERE game_id = $1 AND product_id = $2",
    [GAME, product],
  );
  return result.rows[0];
};

test("rows for every product, NONE without rules; the worker never regrades; the api regrades only on change", async () => {
  const initial = h.parts();
  expect(await sync(initial, false)).toEqual({ created: ["cards/box", "cards/card", "cards/deck"], regraded: [] });
  expect(await ladderRow("deck")).toMatchObject({ source: "NONE" });
  expect(await ladderRow("card")).toMatchObject({ source: "CODE" });
  expect(await sync(initial, true)).toEqual({ created: [], regraded: [] });

  const [cheap, pricey] = await create(h, initial, "card", [
    { attributes: { name: "cheap", cost: 1 } },
    { attributes: { name: "pricey", cost: 9 } },
  ]);
  const gradeOf = async (id: string) =>
    (await h.database.transaction((tx) => initial.useCases.get(tx, GAME, id))).grade;
  expect([await gradeOf(cheap as string), await gradeOf(pricey as string)]).toEqual(["UNGRADED", "rare"]);
  await h.database.pool.query("UPDATE items.items SET deleted_at = now() WHERE id = $1", [cheap]);

  // The code default changes: a worker start leaves rows and grades alone…
  const changed = h.parts([
    cardGame([{ id: "budget", title: "实惠", groups: [[{ attribute: "cost", op: "RANGE", value: { max: 2 } }]] }]),
  ]);
  expect(await sync(changed, false)).toEqual({ created: [], regraded: [] });
  expect(await gradeOf(pricey as string)).toBe("rare");
  // …the api start rewrites the snapshot and regrades every item of the product, deleted ones too.
  expect(await sync(changed, true)).toEqual({ created: [], regraded: [{ product: "cards/card", items: 2 }] });
  expect([await gradeOf(cheap as string), await gradeOf(pricey as string)]).toEqual(["budget", "UNGRADED"]);
  expect(Number((await ladderRow("card"))?.revision)).toBe(1);
  const snapshot = await h.database.transaction((tx) => changed.service.gradeLadderSnapshot(tx, GAME, "card"));
  expect(snapshot.grades.map((g) => g.id)).toEqual(["budget"]);
  expect(await sync(changed, true)).toEqual({ created: [], regraded: [] });
});

test("api and worker starting together regrade once; two api starts regrade once", async () => {
  const back = h.parts([cardGame(DEFAULT_GRADES)]);
  const reports = await Promise.all([sync(back, true), sync(back, false), sync(back, true)]);
  expect(reports.flatMap((r) => r.regraded)).toEqual([{ product: "cards/card", items: 2 }]);
  expect(reports.flatMap((r) => r.created)).toEqual([]);
});

test("L2 reads the row with the code default, NONE for a product without rules, and an ETag that follows the rules", async () => {
  const parts = h.parts([cardGame(DEFAULT_GRADES)]);
  const card = await h.database.transaction((tx) => parts.useCases.ladder(tx, GAME, "card"));
  expect(card.view).toMatchObject({
    product_id: "card",
    source: "CODE",
    grades: [{ id: "epic" }, { id: "rare" }],
    code_default: [{ id: "epic" }, { id: "rare" }],
    tombstones: [],
    updated_at: null,
    actions: { save: { allowed: true }, reset: { allowed: false, reason_code: "GRADE_LADDER_NOT_OVERRIDDEN" } },
  });
  const deck = await h.database.transaction((tx) => parts.useCases.ladder(tx, GAME, "deck"));
  expect(deck.view).toMatchObject({ source: "NONE", grades: [], code_default: null });
  expect(deck.etag).not.toBe(card.etag);
  const again = await h.database.transaction((tx) => parts.useCases.ladder(tx, GAME, "card"));
  expect(again.etag).toBe(card.etag);
  await expect(h.database.transaction((tx) => parts.useCases.ladder(tx, GAME, "nope"))).rejects.toMatchObject({
    code: "NOT_FOUND",
  });
});

test("performance: regrading 100 000 items takes at most 5 seconds", async () => {
  const parts = h.parts([cardGame(DEFAULT_GRADES)]);
  await h.database.pool.query(
    `
      INSERT INTO items.items (id, game_id, product_id, attributes, content_sha256, content_size_bytes, media_type,
                               grade, recommended, created_at)
      SELECT gen_random_uuid(), $1, 'card',
             jsonb_build_object(
               'name', 'n' || g,
               'cost', g % 11,
               'power', (g % 97) / 7.0,
               'foil', g % 13 = 0,
               'rarity', (ARRAY['N', 'R', 'SR'])[1 + g % 3],
               'tags', jsonb_build_array('t' || (g % 5))
             ),
             repeat('a', 64), 1, 'image/png', 'UNGRADED', false, now()
      FROM generate_series(1, 100000) AS g`,
    [GAME],
  );
  await h.database.pool.query("ANALYZE items.items");
  // A ladder exercising the guarded forms on the item's own attributes (EQ, IN, RANGE, CONTAINS, LENGTH).
  const ladder = cardGame([
    {
      id: "top",
      title: "顶级",
      groups: [
        [
          { attribute: "rarity", op: "EQ", value: "SR" },
          { attribute: "cost", op: "RANGE", value: { min: 8 } },
        ],
        [{ attribute: "foil", op: "EQ", value: true }],
      ],
    },
    {
      id: "mid",
      title: "中等",
      groups: [
        [
          { attribute: "rarity", op: "IN", value: ["R", "SR"] },
          { attribute: "power", op: "RANGE", value: { min: 3.5, max: 10 } },
        ],
        [{ attribute: "tags", op: "CONTAINS", value: "t1" }],
      ],
    },
    { id: "low", title: "普通", groups: [[{ attribute: "name", op: "LENGTH", value: { min: 2 } }]] },
  ]);
  const changed = h.parts([ladder]);
  const started = performance.now();
  const report = await sync(changed, true);
  const elapsed = performance.now() - started;
  expect(report.regraded).toEqual([{ product: "cards/card", items: 100_002 }]);
  console.info(`regrade of 100 002 items: ${elapsed.toFixed(0)} ms`);
  expect(elapsed).toBeLessThanOrEqual(5000);
  const counts = await h.database.transaction((tx) =>
    parts.useCases.count(tx, GAME, { group_by: "GRADE", product_id: "card" }),
  );
  expect(counts.total).toBe(100_001);
  expect(counts.groups.map((g) => g.key).sort()).toEqual(["low", "mid", "top"]);
});
