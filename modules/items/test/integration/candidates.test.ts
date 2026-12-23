// The items service for albums on PostgreSQL (ADR-0026 §2–§5): album candidates (`items:search` narrowed to live items
// of one product, an exclusion set, totals counted with it), allocation candidates matched before limited (the same
// condition compiler, a stored grade, recommended then newest), export snapshots and direct sources.
import { AppError } from "@erp4/platform";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { CandidateQuery } from "../../contract/index.ts";
import { asCli, create, fileOf, GAME, type Harness, openHarness } from "./harness.ts";

let h: Harness;
let parts: ReturnType<Harness["parts"]>;

beforeAll(async () => {
  h = await openHarness();
  parts = h.parts();
  await asCli(() => h.database.transaction((tx) => parts.service.syncGradeLadders(tx, { regrade: true })));
});
afterAll(() => h.close());

const execute = (text: string, values: unknown[]) => h.database.pool.query(text, values);
const candidates = (query: Partial<CandidateQuery> & { product_id: string }, exclude: string[]) =>
  h.database.transaction((tx) =>
    parts.service.searchCandidates(
      tx,
      GAME,
      { page: 1, page_size: 50, sort: ["-recommended", "-created_at"], ...query },
      exclude,
    ),
  );

describe("searchCandidates", () => {
  test("live items of the product without the excluded ones; total counts with the exclusion; picking order", async () => {
    const [old, rec, fresh, gone] = await create(h, parts, "card", [
      { attributes: { name: "cand-old" } },
      { attributes: { name: "cand-rec" }, recommended: true },
      { attributes: { name: "cand-fresh" } },
      { attributes: { name: "cand-gone" } },
    ]);
    await execute("UPDATE items.items SET created_at = '2026-01-01T00:00:00Z' WHERE id = $1", [old]);
    await execute("UPDATE items.items SET deleted_at = now() WHERE id = $1", [gone]);
    await create(h, parts, "box", [{ attributes: { name: "cand-box" } }]);

    const all = await candidates({ product_id: "card", q: "cand-" }, []);
    expect(all.items.map((i) => i.id)).toEqual([rec, fresh, old]);
    expect(all.total).toBe(3);

    const page = await candidates({ product_id: "card", q: "cand-", page_size: 1, page: 2 }, [rec as string]);
    expect(page.items.map((i) => i.id)).toEqual([old]);
    expect(page.total).toBe(2);

    // Asking by id still never returns deleted items or other products.
    const byId = await candidates({ product_id: "card", id: [gone as string, fresh as string] }, []);
    expect(byId.items.map((i) => i.id)).toEqual([fresh]);
  });

  test("the same validation as items:search: unknown product, conditions checked against the product", async () => {
    await expect(candidates({ product_id: "ghost" }, [])).rejects.toMatchObject({ code: "PRODUCT_NOT_FOUND" });
    const invalid = await candidates(
      { product_id: "card", conditions: [{ attribute: "nope", op: "EXISTS" }] },
      [],
    ).catch((e: unknown) => e);
    expect(invalid).toBeInstanceOf(AppError);
    expect(invalid).toMatchObject({ code: "VALIDATION_FAILED", errors: [{ pointer: "/conditions/0/attribute" }] });
  });
});

describe("meetConditions and the name preference", () => {
  test("meetConditions answers the ids that satisfy the conditions, by the compiler an item search uses", async () => {
    const [cheap, dear, gone] = await create(h, parts, "card", [
      { attributes: { name: "meet-cheap", cost: 1 } },
      { attributes: { name: "meet-dear", cost: 7 } },
      { attributes: { name: "meet-gone", cost: 1 } },
    ]);
    await execute("UPDATE items.items SET deleted_at = now() WHERE id = $1", [gone]);
    const met = await h.database.transaction((tx) =>
      parts.service.meetConditions(
        tx,
        GAME,
        "card",
        [{ attribute: "cost", op: "RANGE", value: { max: 5 } }],
        [cheap as string, dear as string, gone as string],
      ),
    );
    expect([...met]).toEqual([cheap]);
    await expect(
      h.database.transaction((tx) =>
        parts.service.meetConditions(tx, GAME, "card", [{ attribute: "nope", op: "EXISTS" }], []),
      ),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  });

  test("a preferred attribute value puts its items first without filtering the others out", async () => {
    const [plain, named] = await create(h, parts, "card", [
      { attributes: { name: "pref-plain" } },
      { attributes: { name: "pref-named" } },
    ]);
    const page = await h.database.transaction((tx) =>
      parts.service.searchCandidates(
        tx,
        GAME,
        { page: 1, page_size: 50, sort: ["-created_at"], product_id: "card", q: "pref-" },
        [],
        { attribute: "name", value: "pref-plain" },
      ),
    );
    expect(page.items.map((i) => i.id)).toEqual([plain, named]);
  });
});

describe("selectCandidates", () => {
  test("source grouping follows conditions before LIMIT and excludes origins already held by the album", async () => {
    const [a, b, c] = await create(h, parts, "card", [
      { attributes: { name: "origin-a" } },
      { attributes: { name: "origin-b" } },
      { attributes: { name: "origin-c" } },
    ]);
    const make = (name: string, source: string) => ({
      attributes: { name },
      sources: [{ role: "lead", item_id: source, position: null }],
    });
    const [b1, c1] = await create(h, parts, "deck", [make("pick-b", b as string), make("pick-c", c as string)]);
    const versions = await create(
      h,
      parts,
      "deck",
      Array.from({ length: 8 }, (_, n) => make(`pick-a${n}`, a as string)),
    );
    const selected = await h.database.transaction((tx) =>
      parts.service.selectCandidates(
        tx,
        GAME,
        [
          {
            product_id: "deck",
            distinct_source_role: "lead",
            conditions: [],
            limit: 3,
          },
        ],
        [],
      ),
    );
    expect(selected[0]?.map((r) => r.source_item_id).sort()).toEqual([a, b, c].sort());
    expect(selected[0]?.map((r) => r.id)).toEqual([
      ...versions.slice().sort().reverse().slice(0, 1),
      ...[c1, b1].sort().reverse(),
    ]);
    const held = await h.database.transaction((tx) =>
      parts.service.selectCandidates(
        tx,
        GAME,
        [
          {
            product_id: "deck",
            distinct_source_role: "lead",
            conditions: [],
            limit: 3,
          },
        ],
        [versions[0] as string],
      ),
    );
    expect(held[0]?.map((r) => r.source_item_id).sort()).toEqual([b, c].sort());
    const exact = await h.database.transaction((tx) =>
      parts.service.selectCandidates(
        tx,
        GAME,
        [
          {
            product_id: "deck",
            distinct_source_role: "lead",
            conditions: [{ attribute: "name", op: "EQ", value: "pick-a0" }],
            limit: 1,
          },
        ],
        [],
      ),
    );
    expect(exact[0]?.map((r) => r.id)).toEqual([versions[0]]);
    await expect(
      h.database.transaction((tx) =>
        parts.service.selectCandidates(
          tx,
          GAME,
          [
            {
              product_id: "deck",
              distinct_source_role: "extra",
              conditions: [],
              limit: 1,
            },
          ],
          [],
        ),
      ),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  });

  test("each selector matches its conditions and grade in SQL before its limit, leaving out the excluded items", async () => {
    // Ten cheap items created after two expensive ones: a limit before matching would see only the cheap ones.
    const [exp1, exp2] = await create(h, parts, "card", [
      { attributes: { name: "sel-exp-1", cost: 9 } },
      { attributes: { name: "sel-exp-2", cost: 8 } },
    ]);
    await create(
      h,
      parts,
      "card",
      Array.from({ length: 10 }, (_, i) => ({ attributes: { name: `sel-cheap-${i}`, cost: 1 } })),
    );
    const [sr] = await create(h, parts, "card", [{ attributes: { name: "sel-sr", rarity: "SR", cost: 1 } }]);
    const picked = await h.database.transaction((tx) =>
      parts.service.selectCandidates(
        tx,
        GAME,
        [
          { product_id: "card", conditions: [{ attribute: "cost", op: "RANGE", value: { min: 8 } }], limit: 5 },
          { product_id: "card", conditions: [{ attribute: "cost", op: "RANGE", value: { min: 8 } }], limit: 5 },
          { product_id: "card", grade: "epic", conditions: [], limit: 2 },
          { product_id: "card", conditions: [], limit: 3 },
          { product_id: "card", conditions: [], limit: 0 },
        ],
        [exp1 as string],
      ),
    );
    expect(picked[0]?.map((c) => c.id)).toEqual([exp2]);
    expect(picked[1]?.map((c) => c.id)).toEqual([exp2]);
    expect(picked[2]?.map((c) => c.id)).toEqual([sr]);
    expect(picked[2]?.[0]).toMatchObject({ product_id: "card", grade: "epic", recommended: false });
    expect(picked[2]?.[0]?.created_at).toBeInstanceOf(Date);
    expect(picked[3]).toHaveLength(3);
    expect(picked[4]).toEqual([]);
  });

  test("unknown products and conditions that do not fit are refused with pointers per selector", async () => {
    const select = (selectors: Parameters<typeof parts.service.selectCandidates>[2]) =>
      h.database.transaction((tx) => parts.service.selectCandidates(tx, GAME, selectors, []));
    await expect(select([{ product_id: "ghost", conditions: [], limit: 1 }])).rejects.toMatchObject({
      code: "PRODUCT_NOT_FOUND",
    });
    await expect(
      select([
        { product_id: "card", conditions: [], limit: 1 },
        { product_id: "card", conditions: [{ attribute: "cost", op: "EQ", value: "x" }], limit: 1 },
      ]),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED", errors: [{ pointer: "/selectors/1/conditions/0/value" }] });
  });
});

describe("snapshots and direct sources", () => {
  test("snapshotItems reads items (deleted included) in input order; unknown ids are left out", async () => {
    const [a, b] = await create(h, parts, "card", [
      { attributes: { name: "snap-a", rarity: "SR" }, recommended: true },
      { attributes: { name: "snap-b" } },
    ]);
    await execute("UPDATE items.items SET deleted_at = now() WHERE id = $1", [b]);
    const snapshot = await h.database.transaction((tx) =>
      parts.service.snapshotItems(tx, GAME, [
        b as string,
        "not-an-id",
        a as string,
        "0193a000-0000-7000-8000-000000000000",
      ]),
    );
    expect(snapshot.map((s) => [s.id, s.title, s.grade, s.recommended, s.deleted_at === null])).toEqual([
      [b, "snap-b", "UNGRADED", false, false],
      [a, "snap-a", "epic", true, true],
    ]);
    expect(snapshot[1]?.attributes).toEqual({ name: "snap-a", rarity: "SR" });
    expect(snapshot[1]?.content.media_type).toBe("image/png");
  });

  test("directSources: one level, by item in input order, then role, then position (null for a single role)", async () => {
    const [lead, x1, x2] = await create(h, parts, "card", [
      { attributes: { name: "src-lead" } },
      { attributes: { name: "src-x1" } },
      { attributes: { name: "src-x2" } },
    ]);
    const [deck] = await create(h, parts, "deck", [
      {
        attributes: { name: "src-deck" },
        sources: [
          { role: "extra", position: 1, item_id: x2 as string },
          { role: "lead", position: null, item_id: lead as string },
          { role: "extra", position: 0, item_id: x1 as string },
        ],
      },
    ]);
    const [box] = await create(h, parts, "box", [
      { attributes: { name: "src-box" }, sources: [{ role: "core", position: null, item_id: deck as string }] },
    ]);
    const sources = await h.database.transaction((tx) =>
      parts.service.directSources(tx, GAME, [box as string, deck as string, lead as string]),
    );
    expect(sources).toEqual([
      { item_id: box, role: "core", position: null, source_item_id: deck },
      { item_id: deck, role: "extra", position: 0, source_item_id: x1 },
      { item_id: deck, role: "extra", position: 1, source_item_id: x2 },
      { item_id: deck, role: "lead", position: null, source_item_id: lead },
    ]);
  });
});

test("rank content evidence before filtering or preferring a recommended past measurement", async () => {
  const [lead] = await create(h, parts, "card", [{ attributes: { name: "old evidence" } }]);
  const content = fileOf("same-level-evidence", "application/json");
  const record = (name: string, size?: number) => ({
    content,
    attributes: { name, ...(size === undefined ? {} : { size }) },
    sources: [{ role: "lead", item_id: lead as string, position: null }],
  });
  const [old] = await create(h, parts, "deck", [{ ...record("model-v1", 70), recommended: true }]);
  const select = (value: number) =>
    h.database.transaction((tx) =>
      parts.service.selectCandidates(
        tx,
        GAME,
        [
          {
            product_id: "deck",
            distinct_source_role: "lead",
            latest_by_content: ["name"],
            conditions: [
              { attribute: "name", op: "EQ", value: "model-v1" },
              { attribute: "size", op: "EQ", value },
            ],
            limit: 1,
          },
        ],
        [],
      ),
    );
  await create(h, parts, "deck", [record("model-v2", 85)]);
  expect((await select(70))[0]?.map((i) => i.id)).toEqual([old]);
  const [fresh] = await create(h, parts, "deck", [record("model-v1", 90)]);
  expect(await select(70)).toEqual([[]]);
  expect((await select(90))[0]?.map((i) => i.id)).toEqual([fresh]);
  await create(h, parts, "deck", [record("model-v1")]);
  expect(await select(90)).toEqual([[]]);
});
