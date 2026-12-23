// The start-up ladder sync (ADR-0023 §4): every declared product gets a row (worker and api alike); only the api
// regrades, and only when the code default's digest changed; concurrent starts regrade once. The 100 000-item
// performance gate runs alone in the `perf` layer (test/perf/regrade.test.ts).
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

test("disabling grading retires runtime rules and rejects further edits", async () => {
  const initial = h.parts();
  await sync(initial, true);
  const head = await h.database.transaction((tx) => initial.useCases.ladder(tx, GAME, "card"));
  await asCli(() =>
    h.database.transaction((tx) =>
      initial.useCases.saveLadder(tx, GAME, "card", {
        ifMatch: head.etag,
        grades: [{ id: "runtime", title: "运行时", groups: [[]] }],
      }),
    ),
  );
  const [id] = await create(h, initial, "card", [{ attributes: { name: "graded", cost: 1 } }]);
  expect((await h.database.transaction((tx) => initial.useCases.get(tx, GAME, id as string))).grade).toBe("runtime");
  const disabled = h.parts([cardGame([])]);
  await sync(disabled, true);
  const current = await h.database.transaction((tx) => disabled.useCases.ladder(tx, GAME, "card"));
  expect(current.view).toMatchObject({
    source: "NONE",
    grades: [],
    code_default: null,
    actions: { save: { allowed: false, reason_code: "GRADE_NOT_ENABLED" } },
  });
  expect((await h.database.transaction((tx) => disabled.useCases.get(tx, GAME, id as string))).grade).toBe("UNGRADED");
  await expect(
    asCli(() =>
      h.database.transaction((tx) =>
        disabled.useCases.saveLadder(tx, GAME, "card", {
          ifMatch: current.etag,
          grades: [{ id: "back", title: "恢复", groups: [[]] }],
        }),
      ),
    ),
  ).rejects.toMatchObject({ code: "GRADE_NOT_ENABLED" });
  await expect(
    h.database.transaction((tx) => disabled.service.gradeLadderSnapshot(tx, GAME, "card")),
  ).rejects.toMatchObject({ code: "GRADE_NOT_ENABLED" });
  expect(await sync(disabled, true)).toEqual({ created: [], regraded: [] });
});

test("ungraded products create items without a ladder row", async () => {
  const parts = h.parts();
  await h.database.pool.query("DELETE FROM items.grade_ladders WHERE game_id = $1 AND product_id = $2", [GAME, "deck"]);
  const [id] = await create(h, parts, "deck", [{ attributes: { name: "plain" } }]);
  expect((await h.database.transaction((tx) => parts.useCases.get(tx, GAME, id as string))).grade).toBe("UNGRADED");
  await sync(parts, false);
});
