// Item reads on PostgreSQL (ADR-0007 §2–§4, ADR-0024): stable pages (id breaks ties), attribute sort with missing
// values last, title sort only for one product, name / short-code search, id batch reads (deleted included), derived
// items and Job outputs, counts, lineage, direct sources, thumbnails and deactivated products.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { ItemQuery } from "../../contract/index.ts";
import { asCli, create, fileOf, GAME, type Harness, insertRaw, openHarness } from "./harness.ts";

let h: Harness;
let parts: ReturnType<Harness["parts"]>;

beforeAll(async () => {
  h = await openHarness();
  parts = h.parts();
  await asCli(() => h.database.transaction((tx) => parts.service.syncGradeLadders(tx, { regrade: true })));
});

afterAll(() => h.close());

const search = (query: Partial<ItemQuery>) =>
  h.database.transaction((tx) => parts.useCases.search(tx, GAME, { page: 1, page_size: 200, ...query }));
const titles = async (query: Partial<ItemQuery>) => (await search(query)).items.map((i) => i.title);
const execute = (text: string, values: unknown[]) => h.database.pool.query(text, values);

describe("paging and sorting", () => {
  test("20 items with the same created_at page without repeats or gaps (id breaks the tie)", async () => {
    const ids = await create(
      h,
      parts,
      "box",
      Array.from({ length: 20 }, (_, i) => ({ attributes: { name: `same-${String(i).padStart(2, "0")}` } })),
    );
    await execute("UPDATE items.items SET created_at = '2026-01-01T00:00:00Z' WHERE id = ANY($1::uuid[])", [ids]);
    for (const sort of [undefined, ["created_at"] as const, ["-created_at"] as const]) {
      const seen: string[] = [];
      for (let page = 1; page <= 7; page += 1) {
        const result = await search({ product_id: "box", page, page_size: 3, ...(sort ? { sort: [...sort] } : {}) });
        expect(result.total).toBe(20);
        seen.push(...result.items.map((i) => i.id));
      }
      expect(seen).toHaveLength(20);
      expect(new Set(seen)).toEqual(new Set(ids));
    }
  });

  test("by attribute: typed order, missing (and wrong-typed) values last in both directions, then sort, then id", async () => {
    await h.database.transaction(async (tx) => {
      await insertRaw(parts, tx, "card", { name: "s-10", cost: 10, rarity: "N" });
      await insertRaw(parts, tx, "card", { name: "s-9", cost: 9, rarity: "SR" });
      await insertRaw(parts, tx, "card", { name: "s-missing" });
      await insertRaw(parts, tx, "card", { name: "s-text", cost: "1", rarity: "UR" });
      await insertRaw(parts, tx, "card", { name: "s-2", cost: 2, rarity: "R" });
    });
    const sorted = (order: "ASC" | "DESC", attribute = "cost") =>
      titles({ product_id: "card", q: "s-", sort_attribute: { attribute, order }, sort: ["title"] });
    expect(await sorted("ASC")).toEqual(["s-2", "s-9", "s-10", "s-missing", "s-text"]);
    expect(await sorted("DESC")).toEqual(["s-10", "s-9", "s-2", "s-missing", "s-text"]);
    // ENUM sorts in declaration order (N, R, SR); an undeclared value counts as missing.
    expect(await sorted("ASC", "rarity")).toEqual(["s-10", "s-2", "s-9", "s-missing", "s-text"]);
  });

  test("by grade: ladder position (highest first for -grade), ungraded last in both directions, then sort", async () => {
    await create(h, parts, "card", [
      { attributes: { name: "g-rare", cost: 7 } },
      { attributes: { name: "g-none" } },
      { attributes: { name: "g-epic", rarity: "SR" } },
      { attributes: { name: "g-rare2", foil: true } },
    ]);
    const sorted = (sort: ItemQuery["sort"]) => titles({ product_id: "card", q: "g-", sort });
    expect(await sorted(["-grade", "title"])).toEqual(["g-epic", "g-rare", "g-rare2", "g-none"]);
    expect(await sorted(["grade", "title"])).toEqual(["g-rare", "g-rare2", "g-epic", "g-none"]);
    // 与档位筛选同时用：筛选定范围，排序定先后。
    expect(await titles({ product_id: "card", q: "g-", grade: ["rare", "epic"], sort: ["grade", "-title"] })).toEqual([
      "g-rare2",
      "g-rare",
      "g-epic",
    ]);
  });

  test("title and grade sorts need one product; conditions, grade and sort_attribute need product_id", async () => {
    for (const sort of [["title"], ["-grade"]] as const)
      await expect(search({ sort: [...sort] })).rejects.toMatchObject({
        code: "VALIDATION_FAILED",
        errors: [{ pointer: "/sort/0", code: "NOT_ALLOWED" }],
      });
    for (const query of [
      { grade: ["epic"] },
      { conditions: [{ attribute: "cost", op: "EXISTS" as const }] },
      { sort_attribute: { attribute: "cost", order: "ASC" as const } },
    ])
      await expect(search(query)).rejects.toMatchObject({
        code: "VALIDATION_FAILED",
        errors: [{ pointer: "/product_id", code: "REQUIRED" }],
      });
    await expect(search({ product_id: "nope" })).rejects.toMatchObject({ code: "PRODUCT_NOT_FOUND" });
    await expect(
      search({ product_id: "card", conditions: [{ attribute: "cost", op: "CONTAINS", value: 1 }] }),
    ).rejects.toMatchObject({ errors: [{ pointer: "/conditions/0/op", code: "NOT_ALLOWED" }] });
    await expect(
      search({ product_id: "card", sort_attribute: { attribute: "tags", order: "ASC" } }),
    ).rejects.toMatchObject({ errors: [{ pointer: "/sort_attribute/attribute", code: "NOT_ALLOWED" }] });
  });
});

describe("filters", () => {
  test("q: title contains (case-insensitive, % and _ literal) across products; 6+ hex characters match an id suffix", async () => {
    const [hot, snake, plain] = await create(h, parts, "card", [
      { attributes: { name: "Hot 50% deal" } },
      { attributes: { name: "a_b Snake" } },
      { attributes: { name: "Plain" } },
    ]);
    const [deck] = await create(h, parts, "deck", [{ attributes: { name: "Hot deck" } }]);
    const got = async (q: string) => (await search({ q })).items.map((i) => i.id).sort();
    expect(await got("hot")).toEqual([hot, deck].sort());
    expect(await got("50%")).toEqual([hot]);
    expect(await got("_")).toEqual([snake]);
    expect(await got("  PLAIN ")).toEqual([plain]);
    expect(await got((plain as string).slice(-6).toUpperCase())).toEqual([plain]);
    expect(await got((plain as string).slice(-5))).toEqual([]);
  });

  test("id[] reads deleted items too; malformed ids name nothing; other filters exclude deleted items", async () => {
    const [kept, gone] = await create(h, parts, "card", [
      { attributes: { name: "kept" } },
      { attributes: { name: "gone" } },
    ]);
    await execute("UPDATE items.items SET deleted_at = now(), deletion_generation = 1 WHERE id = $1", [gone]);
    const byId = await search({ id: [kept as string, gone as string, "not-a-uuid"] });
    expect(byId.items.map((i) => [i.title, i.deleted_at !== null, i.actions.delete.reason_code ?? null])).toEqual(
      expect.arrayContaining([
        ["kept", false, null],
        ["gone", true, "ITEM_DELETED"],
      ]),
    );
    expect(byId.total).toBe(2);
    expect(await titles({ q: "gone" })).toEqual([]);
    expect((await search({ id: ["not-a-uuid"] })).total).toBe(0);
  });

  test("derived items (source_item_id), Job outputs (producer_job_id), recommended and created_at range", async () => {
    const [lead] = await create(h, parts, "card", [{ attributes: { name: "lead" } }]);
    const job = "0193a000-0000-7000-8000-000000000001";
    const [deck] = await create(
      h,
      parts,
      "deck",
      [
        {
          attributes: { name: "derived" },
          sources: [{ role: "lead", position: null, item_id: lead as string }],
          recommended: true,
        },
      ],
      job,
    );
    expect((await search({ source_item_id: lead as string })).items.map((i) => i.id)).toEqual([deck]);
    expect((await search({ source_item_id: "nope" })).total).toBe(0);
    expect((await search({ producer_job_id: [job] })).items.map((i) => i.id)).toEqual([deck]);
    expect((await search({ product_id: "deck", recommended: true })).items.map((i) => i.id)).toEqual([deck]);
    const [row] = (await search({ id: [deck as string] })).items;
    expect(row?.producer_job_id).toBe(job);
    expect((await search({ id: [deck as string], created_at_from: row?.created_at })).total).toBe(1);
    expect((await search({ id: [deck as string], created_at_to: row?.created_at })).total).toBe(0);
    // The lead has a live derived item: deleting it is refused (the items module's own holder).
    const [leadRow] = (await search({ id: [lead as string] })).items;
    expect(leadRow?.actions).toEqual({
      delete: { allowed: false, reason_code: "ITEM_HAS_HOLDERS", reason: "件仍被引用" },
      play: { allowed: false, reason_code: "PRODUCT_HAS_NO_PLAYER", reason: "产品没有试玩器" },
    });
  });

  test(":count by product ignores product_id; by grade applies the other filters", async () => {
    const before = await h.database.transaction((tx) =>
      parts.useCases.count(tx, GAME, { group_by: "PRODUCT", product_id: "box" }),
    );
    const boxes = before.groups.find((g) => g.key === "box")?.count ?? 0;
    expect(before.groups.map((g) => g.key)).toContain("card");
    expect(before.total).toBe(before.groups.reduce((s, g) => s + g.count, 0));
    await create(h, parts, "card", [
      { attributes: { name: "cnt-epic", rarity: "SR" } },
      { attributes: { name: "cnt-rare", cost: 7 } },
      { attributes: { name: "cnt-rare2", cost: 8 } },
    ]);
    const grades = await h.database.transaction((tx) =>
      parts.useCases.count(tx, GAME, { group_by: "GRADE", product_id: "card", q: "cnt-", grade: ["epic"] }),
    );
    expect(grades).toEqual({
      groups: [
        { key: "epic", count: 1 },
        { key: "rare", count: 2 },
      ],
      total: 3,
    });
    await expect(
      h.database.transaction((tx) => parts.useCases.count(tx, GAME, { group_by: "GRADE" })),
    ).rejects.toMatchObject({ errors: [{ pointer: "/product_id", code: "REQUIRED" }] });
    await expect(
      h.database.transaction((tx) => parts.useCases.count(tx, GAME, { group_by: "PRODUCT", grade: ["epic"] })),
    ).rejects.toMatchObject({ errors: [{ pointer: "/grade", code: "NOT_ALLOWED" }] });
    expect(boxes).toBeGreaterThan(0);
  });
});

describe("lineage, sources and thumbnails", () => {
  test("detail lists direct sources in role order (single role position null); lineage walks every level", async () => {
    const [art, lead, e1, e0] = await create(h, parts, "card", [
      { attributes: { name: "art" } },
      { attributes: { name: "lead" } },
      { attributes: { name: "extra-1" } },
      { attributes: { name: "extra-0" } },
    ]);
    const [deck] = await create(h, parts, "deck", [
      {
        attributes: { name: "deck" },
        sources: [
          { role: "art", position: null, item_id: art as string },
          { role: "extra", position: 1, item_id: e1 as string },
          { role: "extra", position: 0, item_id: e0 as string },
          { role: "lead", position: null, item_id: lead as string },
        ],
      },
    ]);
    const [box] = await create(h, parts, "box", [
      { attributes: { name: "box" }, sources: [{ role: "core", position: null, item_id: deck as string }] },
    ]);
    const detail = await h.database.transaction((tx) => parts.useCases.get(tx, GAME, deck as string));
    expect(detail.sources.map((s) => [s.role, s.position, s.item?.purged === false ? s.item.title : null])).toEqual([
      ["lead", null, "lead"],
      ["extra", 0, "extra-0"],
      ["extra", 1, "extra-1"],
      ["art", null, "art"],
    ]);
    // Declaration order lead → extra → art: the lead's image is the deck's and the box's thumbnail.
    expect(detail.thumbnail).toEqual({ item_id: lead });
    const [boxRow] = (await search({ id: [box as string] })).items;
    expect(boxRow?.thumbnail).toEqual({ item_id: lead });
    const [leadRow] = (await search({ id: [lead as string] })).items;
    expect(leadRow?.thumbnail).toEqual({ item_id: lead });

    const lineage = await h.database.transaction((tx) => parts.useCases.lineage(tx, GAME, box as string));
    expect(lineage.nodes.map((n) => n.id).sort()).toEqual([art, lead, e1, e0, deck, box].sort());
    expect(lineage.edges).toHaveLength(5);
    expect(lineage.edges).toContainEqual({ item_id: box, source_item_id: deck, role: "core", position: null });
    expect(lineage.edges).toContainEqual({ item_id: deck, source_item_id: e1, role: "extra", position: 1 });
  });

  test("a purged source reads as { id, purged: true } and missing; the next image up is the thumbnail", async () => {
    const [lead, art] = await create(h, parts, "card", [
      { attributes: { name: "p-lead" } },
      { attributes: { name: "p-art" } },
    ]);
    const [deck] = await create(h, parts, "deck", [
      {
        attributes: { name: "p-deck" },
        sources: [
          { role: "lead", position: null, item_id: lead as string },
          { role: "art", position: null, item_id: art as string },
        ],
      },
    ]);
    await execute("DELETE FROM items.items WHERE id = $1", [lead]);
    const detail = await h.database.transaction((tx) => parts.useCases.get(tx, GAME, deck as string));
    expect(detail.sources[0]).toEqual({
      role: "lead",
      position: null,
      item: { id: lead, purged: true },
      missing: true,
    });
    expect(detail.thumbnail).toEqual({ item_id: art });
    const lineage = await h.database.transaction((tx) => parts.useCases.lineage(tx, GAME, deck as string));
    expect(lineage.nodes).toContainEqual({ id: lead, purged: true });
    const summaries = await h.database.transaction((tx) =>
      parts.service.summaries(tx, GAME, [deck as string, lead as string]),
    );
    expect(summaries.map((s) => s.purged)).toEqual([false, true]);
  });

  test("unknown items are 404; items of a product that left the code keep their titles", async () => {
    await expect(
      h.database.transaction((tx) => parts.useCases.get(tx, GAME, "0193a000-0000-7000-8000-00000000dead")),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(h.database.transaction((tx) => parts.useCases.get(tx, GAME, "i1"))).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    const id = await h.database.transaction((tx) =>
      insertRaw(parts, tx, "poster", { label: "旧海报" }, [], "image/png"),
    );
    h.deactivated.push({
      default_grades: null,
      id: "poster",
      title_attribute: "label",
      attributes: [
        { name: "label", type: "STRING", item_type: null, constraints: {}, enum_values: null, required: true },
      ],
      media: { content: ["image/png"], report: null },
      sources: [],
    });
    const [row] = (await search({ id: [id] })).items;
    expect(row).toMatchObject({ title: "旧海报", product_id: "poster", thumbnail: { item_id: id } });
    await expect(
      asCli(() =>
        h.database.transaction((tx) =>
          parts.service.createItems(tx, {
            game_id: GAME,
            product_id: "poster",
            producer_job_id: null,
            items: [
              { attributes: { label: "新" }, content: fileOf("x"), report: null, sources: [], recommended: false },
            ],
          }),
        ),
      ),
    ).rejects.toMatchObject({ code: "PRODUCT_FROZEN" });
  });
});
