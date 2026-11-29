// Performance gate (ADR-0023 §4): one guarded UPDATE … CASE regrades 100 000 items within 5 seconds. It runs in the
// `perf` layer, alone (no other test file beside it), so the measurement is not the machine's load.
import { afterAll, beforeAll, expect, test } from "vitest";
import { asCli, cardGame, DEFAULT_GRADES, GAME, type Harness, openHarness } from "../integration/harness.ts";

let h: Harness;

beforeAll(async () => {
  h = await openHarness({ poolMax: 10 });
});
afterAll(() => h.close());

const sync = (parts: ReturnType<Harness["parts"]>, regrade: boolean) =>
  asCli(() => h.database.transaction((tx) => parts.service.syncGradeLadders(tx, { regrade })));

test("performance: regrading 100 000 items takes at most 5 seconds", async () => {
  const parts = h.parts([cardGame(DEFAULT_GRADES)]);
  // The ladder row as a start-up would leave it, before the items exist.
  await sync(parts, true);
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
  expect(report.regraded).toEqual([{ product: "cards/card", items: 100_000 }]);
  console.info(`regrade of 100 000 items: ${elapsed.toFixed(0)} ms`);
  expect(elapsed).toBeLessThanOrEqual(5000);
  const counts = await h.database.transaction((tx) =>
    parts.useCases.count(tx, GAME, { group_by: "GRADE", product_id: "card" }),
  );
  expect(counts.total).toBe(100_000);
  expect(counts.groups.map((g) => g.key).sort()).toEqual(["low", "mid", "top"]);
});
