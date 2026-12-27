// The product lifecycle on the assembled host (ADR-0043), PostgreSQL + MinIO: a first assembly registers the products
// and the data, a second one with changed code (and the Job engine's worker) syncs them into a plan, which is read,
// confirmed (`products.apply` runs as a Job) and judged by what it leaves behind. One scenario per describe.
import { randomUUID } from "node:crypto";
import { runInContext, sha256Hex } from "@erp4/platform";
import { defineGame, defineJob, defineProduct, type GameDeclaration, z } from "@erp4/sdk";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  type AlbumsHarness,
  call,
  cellsOf,
  createAlbum,
  etagOf,
  GAME,
  type JobBody,
  openAlbumsHarness,
  place,
  settled,
} from "./albums-harness.ts";

const control = { gate: null as Promise<void> | null };

interface Variant {
  /** The upper bound of the card's `power`. */
  readonly powerMax?: number;
  /** A new required `faction` GIVEN attribute. */
  readonly faction?: boolean;
  readonly retireB?: boolean;
  /** The card is declared as `unit` with `strength`, formerly `card` with `power`. */
  readonly renamed?: boolean;
  readonly relic?: boolean;
  /** A new required `description` STRING attribute, which the product also declares as its `description_attribute`. */
  readonly described?: boolean;
  /** A new required `note` GIVEN attribute on the relic, which decks are made from. */
  readonly relicNote?: boolean;
  /** A `sleeve` product whose source role names the card (`card`, or `unit` once renamed): the code drops it later. */
  readonly sleeve?: boolean;
}

function lifeGame(v: Variant = {}): GameDeclaration {
  const cardId = v.renamed === true ? "unit" : "card";
  const power = v.renamed === true ? "strength" : "power";
  const attributes = (powerName: string) => [
    { name: "name", title: "名称", type: "STRING", required: true, source: "GIVEN", key: true } as const,
    {
      name: powerName,
      ...(v.renamed === true ? { formerly: ["power"] } : {}),
      title: "强度",
      type: "INTEGER",
      required: true,
      source: "GIVEN",
      constraints: { min: 0, max: v.powerMax ?? 100 },
    } as const,
    ...(v.described === true
      ? [
          {
            name: "description",
            title: "描述",
            type: "STRING",
            constraints: { min_length: 1, max_length: 600 },
            required: true,
            source: "GIVEN",
          } as const,
        ]
      : []),
    ...(v.faction === true
      ? [
          {
            name: "faction",
            title: "阵营",
            type: "ENUM",
            enum_values: [{ value: "A", title: "甲" }, ...(v.retireB ? [] : [{ value: "B", title: "乙" }])],
            required: true,
            source: "GIVEN",
          } as const,
        ]
      : []),
  ];
  const card = defineProduct({
    id: cardId,
    ...(v.renamed === true ? { formerly: ["card"] } : {}),
    title: "卡",
    attributes: attributes(power),
    title_attribute: "name",
    ...(v.described === true ? { description_attribute: "description" } : {}),
    media: { content: ["text/plain"] },
    default_grades: [{ id: "strong", title: "强", groups: [[{ attribute: power, op: "RANGE", value: { min: 50 } }]] }],
  });
  const relic = defineProduct({
    id: "relic",
    title: "遗物",
    attributes: [
      { name: "name", title: "名称", type: "STRING", required: true, source: "GIVEN", key: true },
      ...(v.relicNote === true
        ? [{ name: "note", title: "备注", type: "STRING" as const, required: true, source: "GIVEN" as const }]
        : []),
    ],
    title_attribute: "name",
    media: { content: ["text/plain"] },
  });
  const deck = defineProduct({
    id: "deck",
    title: "卡组",
    attributes: [{ name: "name", title: "名称", type: "STRING", required: true, source: "GIVEN", key: true }],
    title_attribute: "name",
    media: { content: ["text/plain"] },
    sources: [{ role: "base", title: "底", product: "relic", required: false }],
  });
  const makeCard = defineJob({
    type: "shelf.card_make",
    title: "做卡",
    description: "做一张卡",
    kind: "PRODUCTION",
    execution: "LEAF",
    product: cardId,
    max_items: 1,
    params: z.strictObject({ name: z.string().meta({ title: "名称" }), power: z.int().meta({ title: "强度" }) }),
    errors: [],
    async execute(_ctx, params) {
      await control.gate;
      return {
        items: [
          {
            attributes: { name: params.name, [power]: params.power },
            content: { bytes: new TextEncoder().encode(params.name), media_type: "text/plain" },
          },
        ],
      };
    },
  });
  const makeRelic = defineJob({
    type: "shelf.relic_make",
    title: "做遗物",
    description: "做一件遗物",
    kind: "PRODUCTION",
    execution: "LEAF",
    product: "relic",
    max_items: 1,
    params: z.strictObject({ name: z.string().meta({ title: "名称" }) }),
    errors: [],
    async execute(_ctx, params) {
      return {
        items: [
          {
            attributes: { name: params.name },
            content: { bytes: new TextEncoder().encode(params.name), media_type: "text/plain" },
          },
        ],
      };
    },
  });
  const sleeve = defineProduct({
    id: "sleeve",
    title: "卡套",
    attributes: [{ name: "name", title: "名称", type: "STRING", required: true, source: "GIVEN", key: true }],
    title_attribute: "name",
    media: { content: ["text/plain"] },
    sources: [{ role: "of", title: "套的卡", product: cardId, required: false }],
  });
  const withRelic = v.relic !== false;
  return defineGame({
    id: GAME,
    title: "书架",
    products: [card, ...(withRelic ? [relic, deck] : []), ...(v.sleeve === true ? [sleeve] : [])],
    jobs: [makeCard, ...(withRelic ? [makeRelic] : [])],
  });
}

interface Made {
  readonly attributes: Record<string, unknown>;
  readonly sources?: readonly { role: string; position: number | null; item_id: string }[];
}

/** Creates items of a product through the items service (ledger first, then the bytes, as production does). */
async function makeItems(h: AlbumsHarness, productId: string, items: readonly Made[]): Promise<string[]> {
  const prepared = items.map((item) => {
    const bytes = new TextEncoder().encode(`${productId}-${randomUUID()}`);
    return {
      bytes,
      item: {
        attributes: item.attributes,
        content: { sha256: sha256Hex(bytes), size_bytes: bytes.byteLength, media_type: "text/plain" },
        report: null,
        sources: item.sources ?? [],
        recommended: false,
      },
    };
  });
  await h.database.transaction(async (tx) => {
    for (const p of prepared) await h.items.registerBlob(tx, p.item.content);
  });
  for (const p of prepared) await h.items.putBlob(p.bytes, "text/plain");
  const ids = await runInContext({ request_id: randomUUID(), source: "CLI", game_id: GAME }, () =>
    h.database.transaction((tx) =>
      h.items.createItems(tx, {
        game_id: GAME,
        product_id: productId,
        producer_job_id: null,
        items: prepared.map((p) => p.item),
      }),
    ),
  );
  return [...ids];
}

const cardsOf = (h: AlbumsHarness, ...powers: number[]) =>
  makeItems(
    h,
    "card",
    powers.map((power) => ({ attributes: { name: `卡${power}`, power } })),
  );

/** A first assembly arranges the data under `before`; the second, with the worker, runs `after` on the same database. */
async function scenario(
  before: Variant,
  after: Variant,
  arrange: (h: AlbumsHarness) => Promise<void>,
  options: { client?: boolean } = {},
): Promise<AlbumsHarness> {
  const first = await openAlbumsHarness({ games: [lifeGame(before)], ...(options.client ? { client: true } : {}) });
  await arrange(first);
  await first.close({ keepDatabase: true });
  return openAlbumsHarness({ games: [lifeGame(after)], testDb: first.testDb, bucket: first.bucket, worker: true });
}

const plan = async (h: AlbumsHarness) => (await call(h, "GET", "/product-plan")).body;
const entryOf = async (h: AlbumsHarness, productId: string) =>
  (await plan(h)).entries.find((e: { product_id: string }) => e.product_id === productId);
const apply = (h: AlbumsHarness, productId: string, digest: string, backfill?: Record<string, unknown>) =>
  call(h, "POST", `/products/${productId}:apply`, {
    body: { plan_digest: digest, ...(backfill === undefined ? {} : { backfill }) },
  });
/** Confirms the product's entry and waits for its Job. */
async function confirm(h: AlbumsHarness, productId: string, backfill?: Record<string, unknown>): Promise<JobBody> {
  const entry = await entryOf(h, productId);
  const accepted = await apply(h, productId, entry.digest, backfill);
  expect(accepted.status, JSON.stringify(accepted.body)).toBe(202);
  return settled(h, accepted.body.id);
}
const rows = async (h: AlbumsHarness, text: string, values: unknown[] = []) =>
  (await h.sql.query(text, values)).rows as Record<string, unknown>[];

describe("tightening a constraint", () => {
  let h: AlbumsHarness;
  let ids: string[];
  let albumId: string;
  beforeAll(async () => {
    h = await scenario({ powerMax: 100 }, { powerMax: 50 }, async (first) => {
      const made = await cardsOf(first, 10, 30, 80, 90);
      ids = made;
      const album = await createAlbum(first, "册", [{ name: "一", requirements: [{ product_id: "card", count: 2 }] }]);
      albumId = album.id;
      const cells = await cellsOf(first, album.id);
      await place(first, album.id, [
        [cells[0]?.id as string, made[0] as string],
        [cells[1]?.id as string, made[2] as string],
      ]);
    });
  }, 60_000);
  afterAll(() => h.close());

  test("a constraint change rejects stale and concurrent confirmations, trashes invalid items and thaws the product", async () => {
    // 这是一次变更的完整生命周期，各步共享状态只存在于这一条测试内。
    const entry = await entryOf(h, "card");
    expect(entry).toMatchObject({ kind: "IMPACT", job_id: null, impact: { items: 4, noncompliant: 2 } });
    expect(entry.impact.samples.map((s: { item_id: string }) => s.item_id).sort()).toEqual([ids[2], ids[3]].sort());
    await expect(makeItems(h, "card", [{ attributes: { name: "新", power: 1 } }])).rejects.toMatchObject({
      code: "PRODUCT_FROZEN",
    });
    await expect(makeItems(h, "relic", [{ attributes: { name: "遗" } }])).resolves.toHaveLength(1);
    const current = await entryOf(h, "card");
    expect((await apply(h, "card", "0".repeat(64))).body).toMatchObject({ status: 409, code: "PRODUCT_PLAN_STALE" });
    const both = await Promise.all([apply(h, "card", current.digest), apply(h, "card", current.digest)]);
    expect(both.map((r) => r.status).sort()).toEqual([202, 409]);
    expect(both.find((r) => r.status === 409)?.body.code).toBe("PRODUCT_PLAN_STALE");
    const job = await settled(h, both.find((r) => r.status === 202)?.body.id);
    expect(job.state, JSON.stringify(job.failure)).toBe("SUCCEEDED");
    expect(job.result).toMatchObject({ kind: "IMPACT", items_trashed: 2 });
    const state = await rows(h, "SELECT id, deleted_at, deletion_reason FROM items.items WHERE product_id = 'card'");
    const trashed = state.filter((r) => r.deleted_at !== null).map((r) => r.id);
    expect(trashed.sort()).toEqual([ids[2], ids[3]].sort());
    expect(state.find((r) => r.id === ids[2])?.deletion_reason).toContain("RANGE");
    const restored = await call(h, "POST", "/trash-entries:batch-restore", {
      body: { entries: [{ kind: "ITEM", id: ids[2], deletion_generation: 1 }] },
    });
    expect(restored.body.results[0].problem.code).toBe("TRASH_ITEM_NONCOMPLIANT");
    const cells = await cellsOf(h, albumId);
    expect(cells.map((c) => c.item?.id ?? null)).toEqual([ids[0], null]);
    const audit = await rows(
      h,
      "SELECT after FROM audit.records WHERE object_kind = 'ALBUM' AND object_id = $1 AND action = 'ALBUM_SET_CELLS'",
      [albumId],
    );
    expect(audit.some((r) => JSON.stringify(r.after).includes("reason"))).toBe(true);
    expect((await plan(h)).entries).toEqual([]);
    await expect(makeItems(h, "card", [{ attributes: { name: "新", power: 1 } }])).resolves.toHaveLength(1);
    const changes = (await call(h, "GET", "/products/card/changes")).body;
    expect(changes.items.filter((c: { category: string }) => c.category === "IMPACT")).toEqual([
      expect.objectContaining({ items_affected: 4, items_trashed: 2 }),
    ]);
    expect(await etagOf(h, albumId)).toBeDefined();
  });
});

describe("a new required attribute", () => {
  let h: AlbumsHarness;
  beforeAll(async () => {
    h = await scenario({}, { faction: true }, async (first) => {
      await cardsOf(first, 10, 60, 70);
    });
  }, 60_000);
  afterAll(() => h.close());

  test("a backfill that does not fit is refused, a fitting one migrates every item", async () => {
    const entry = await entryOf(h, "card");
    expect(entry.impact).toMatchObject({ items: 3, noncompliant: 3 });
    const bad = await apply(h, "card", entry.digest, { faction: "Z" });
    expect(bad.body).toMatchObject({ status: 422, code: "PRODUCT_BACKFILL_INVALID" });
    const other = await apply(h, "card", entry.digest, { name: "改名" });
    expect(other.body.code).toBe("PRODUCT_BACKFILL_INVALID");
    const job = await confirm(h, "card", { faction: "A" });
    expect(job.state, JSON.stringify(job.failure)).toBe("SUCCEEDED");
    expect(job.result).toMatchObject({ items_affected: 3, items_trashed: 0 });
    const state = await rows(h, "SELECT attributes, grade, deleted_at FROM items.items WHERE product_id = 'card'");
    expect(state.every((r) => (r.attributes as { faction: string }).faction === "A" && r.deleted_at === null)).toBe(
      true,
    );
    expect(state.filter((r) => r.grade === "strong")).toHaveLength(2);
  });
});

describe("a new required attribute given per item", () => {
  let h: AlbumsHarness;
  let ids: string[];
  beforeAll(async () => {
    h = await scenario({}, { faction: true }, async (first) => {
      ids = await cardsOf(first, 10, 60, 70);
    });
  }, 60_000);
  afterAll(() => h.close());

  test("a map must cover every item that lacks it, then each item keeps its own value", async () => {
    const entry = await entryOf(h, "card");
    const partial = await apply(h, "card", entry.digest, {
      faction: { [ids[0] as string]: "A", [ids[1] as string]: "B" },
    });
    expect(partial.body).toMatchObject({ status: 422, code: "PRODUCT_BACKFILL_INVALID" });
    expect(partial.body.errors.map((e: { pointer: string }) => e.pointer)).toEqual([`/backfill/faction/${ids[2]}`]);
    const badValue = await apply(h, "card", entry.digest, {
      faction: { [ids[0] as string]: "A", [ids[1] as string]: "B", [ids[2] as string]: "Z" },
    });
    expect(badValue.body.code).toBe("PRODUCT_BACKFILL_INVALID");
    const job = await confirm(h, "card", {
      faction: { [ids[0] as string]: "A", [ids[1] as string]: "B", [ids[2] as string]: "A" },
    });
    expect(job.state, JSON.stringify(job.failure)).toBe("SUCCEEDED");
    expect(job.result).toMatchObject({ items_affected: 3, items_trashed: 0 });
    const state = await rows(h, "SELECT id, attributes FROM items.items");
    const factionOf = (id: string) =>
      (state.find((r) => r.id === id)?.attributes as { faction?: string } | undefined)?.faction;
    expect(ids.map(factionOf)).toEqual(["A", "B", "A"]);
  });
});

describe("a new required description, with the display declaration that points at it", () => {
  let h: AlbumsHarness;
  let ids: string[];
  beforeAll(async () => {
    h = await scenario({}, { described: true }, async (first) => {
      ids = await cardsOf(first, 10, 60);
    });
  }, 60_000);
  afterAll(() => h.close());

  test("the plan holds the entry; a per-item map fills each item, then the declaration shows the description", async () => {
    const entry = await entryOf(h, "card");
    expect(entry.impact).toMatchObject({ items: 2, noncompliant: 2 });
    const byPath = new Map(entry.changes.map((c: { path: string; category: string }) => [c.path, c.category]));
    expect(byPath.get("attributes.description")).toBe("IMPACT");
    expect(byPath.get("description_attribute")).toBe("LOSSLESS");
    const descriptions = { [ids[0] as string]: "第一张", [ids[1] as string]: "第二张" };
    const job = await confirm(h, "card", { description: descriptions });
    expect(job.state, JSON.stringify(job.failure)).toBe("SUCCEEDED");
    const state = await rows(h, "SELECT id, attributes FROM items.items");
    const descriptionOf = (id: string) =>
      (state.find((r) => r.id === id)?.attributes as { description?: string } | undefined)?.description;
    expect(ids.map(descriptionOf)).toEqual(["第一张", "第二张"]);
    const products = (await call(h, "GET", "/products")).body.items as {
      id: string;
      description_attribute: string | null;
    }[];
    expect(products.find((p) => p.id === "card")?.description_attribute).toBe("description");
    expect((await plan(h)).entries.filter((e: { product_id: string }) => e.product_id === "card")).toEqual([]);
  });
});

describe("a removed attribute", () => {
  let h: AlbumsHarness;
  let ids: string[];
  beforeAll(async () => {
    h = await scenario({ faction: true }, { powerMax: 50 }, async (first) => {
      ids = await makeItems(
        first,
        "card",
        [10, 20, 80].map((power) => ({ attributes: { name: `卡${power}`, power, faction: "A" } })),
      );
      expect((await call(first, "DELETE", `/items/${ids[1]}`)).status).toBe(204);
    });
  }, 60_000);
  afterAll(() => h.close());

  test("only its values are dropped; items stay unless something else no longer fits", async () => {
    const entry = await entryOf(h, "card");
    expect(entry.impact).toMatchObject({ items: 3, noncompliant: 1 });
    expect(entry.impact.samples.map((s: { item_id: string }) => s.item_id)).toEqual([ids[2]]);
    const job = await confirm(h, "card");
    expect(job.state, JSON.stringify(job.failure)).toBe("SUCCEEDED");
    expect(job.result).toMatchObject({ items_affected: 3, items_trashed: 1 });
    const [kept] = await rows(h, "SELECT attributes, deleted_at FROM items.items WHERE id = $1", [ids[0]]);
    expect(kept).toEqual({ attributes: { name: "卡10", power: 10 }, deleted_at: null });
    const restored = await call(h, "POST", "/trash-entries:batch-restore", {
      body: { entries: [{ kind: "ITEM", id: ids[1], deletion_generation: 1 }] },
    });
    expect(restored.body.results[0].status, JSON.stringify(restored.body)).toBe(200);
  });
});

describe("deleting a product", () => {
  let h: AlbumsHarness;
  let scheduleId: string;
  beforeAll(async () => {
    h = await scenario({}, { relic: false }, async (first) => {
      const relics = await makeItems(first, "relic", [
        { attributes: { name: "遗一" } },
        { attributes: { name: "遗二" } },
        { attributes: { name: "遗三" } },
      ]);
      await call(first, "DELETE", `/items/${relics[2]}`);
      const [card] = await cardsOf(first, 5);
      const album = await createAlbum(first, "册", [
        {
          name: "一",
          requirements: [
            { product_id: "relic", count: 1 },
            { product_id: "card", count: 1 },
          ],
        },
        { name: "二", requirements: [{ product_id: "relic", count: 1 }] },
      ]);
      const cells = await cellsOf(first, album.id);
      const relicCells = cells.filter((c) => c.product_id === "relic");
      const cardCell = cells.find((c) => c.product_id === "card");
      await place(first, album.id, [
        [relicCells[0]?.id as string, relics[0] as string],
        [cardCell?.id as string, card as string],
      ]);
      const created = await call(first, "POST", "/schedules", {
        body: {
          name: "补遗物",
          rule: { kind: "RECURRING", cron: "0 9 * * *", timezone: "Asia/Shanghai" },
          job: { type: "shelf.relic_make", params: { name: "补" } },
          condition: { kind: "ITEMS_STOCK_BELOW", product_id: "relic", threshold: 5 },
        },
      });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      scheduleId = created.body.id;
    });
  }, 60_000);
  afterAll(() => h.close());

  test("the plan has a deletion entry; confirming leaves no reference behind", async () => {
    expect(await entryOf(h, "relic")).toMatchObject({ kind: "DELETE", impact: { items: 3 } });
    const job = await confirm(h, "relic");
    expect(job.state, JSON.stringify(job.failure)).toBe("SUCCEEDED");
    expect(job.result).toMatchObject({ kind: "DELETE", items_affected: 3 });
    // The game's other dropped product (deck, no items) is still waiting for its own confirmation.
    expect((await plan(h)).entries.map((e: { product_id: string }) => e.product_id)).toEqual(["deck"]);
    expect(await rows(h, "SELECT id FROM items.items WHERE product_id = 'relic'")).toEqual([]);
    expect(await rows(h, "SELECT product_id FROM items.grade_ladders WHERE product_id = 'relic'")).toEqual([]);
    expect(await rows(h, "SELECT product_id FROM items.grade_tombstones WHERE product_id = 'relic'")).toEqual([]);
    expect(await rows(h, "SELECT id FROM albums.cells WHERE product_id = 'relic'")).toEqual([]);
    expect(await rows(h, "SELECT product_id FROM games.products WHERE product_id = 'relic'")).toEqual([]);
    const slots = await rows(h, "SELECT id FROM albums.slots");
    expect(slots).toHaveLength(1);
    const schedule = (await call(h, "GET", `/schedules/${scheduleId}`)).body;
    expect(schedule).toMatchObject({ state: "PAUSED", pause_reason: { reason: "DEFINITION_INVALID" } });
    const card = await rows(h, "SELECT id FROM items.items WHERE product_id = 'card' AND deleted_at IS NULL");
    expect(card).toHaveLength(1);
    expect((await call(h, "GET", "/products/relic/changes")).body.items[0]).toMatchObject({ category: "DELETE" });
  });
});

describe("what blocks a change", () => {
  let h: AlbumsHarness;
  let albumId: string;
  let deckItem: string;
  beforeAll(async () => {
    h = await scenario({}, { relic: false }, async (first) => {
      const [relic] = await makeItems(first, "relic", [{ attributes: { name: "遗" } }]);
      const [deck] = await makeItems(first, "deck", [
        { attributes: { name: "组" }, sources: [{ role: "base", position: null, item_id: relic as string }] },
      ]);
      deckItem = deck as string;
      const album = await createAlbum(first, "册", [{ name: "一", requirements: [{ product_id: "relic", count: 1 }] }]);
      albumId = album.id;
      const cells = await cellsOf(first, album.id);
      await place(first, album.id, [[cells[0]?.id as string, relic as string]]);
      const published = await call(first, "POST", `/albums/${album.id}:publish`, {
        ifMatch: await etagOf(first, album.id),
      });
      expect(published.status, JSON.stringify(published.body)).toBe(200);
    });
  }, 60_000);
  afterAll(() => h.close());

  test("a published album and an item made from it refuse, then each is dealt with", async () => {
    const entry = await entryOf(h, "relic");
    const refused = await apply(h, "relic", entry.digest);
    expect(refused.body).toMatchObject({ status: 409, code: "PRODUCT_APPLY_BLOCKED" });
    const kinds = refused.body.holders.map((x: { kind: string }) => x.kind).sort();
    expect(kinds).toEqual(["ALBUM", "ITEM"]);
    await call(h, "POST", `/albums/${albumId}:withdraw`, { ifMatch: await etagOf(h, albumId) });
    expect((await apply(h, "relic", entry.digest)).body.holders.map((x: { kind: string }) => x.kind)).toEqual(["ITEM"]);
    expect((await call(h, "DELETE", `/items/${deckItem}`)).status).toBe(204);
    const purged = await call(h, "POST", "/trash-entries:batch-purge", {
      body: { entries: [{ kind: "ITEM", id: deckItem, deletion_generation: 1 }] },
    });
    expect(purged.body.results[0].status).toBe(204);
    const job = await confirm(h, "relic");
    expect(job.state, JSON.stringify(job.failure)).toBe("SUCCEEDED");
  });
});

describe("a published album in the trash", () => {
  async function trashedAlbum(first: AlbumsHarness) {
    const [relic] = await makeItems(first, "relic", [{ attributes: { name: "遗" } }]);
    const album = await createAlbum(first, "册", [{ name: "一", requirements: [{ product_id: "relic", count: 1 }] }]);
    const cells = await cellsOf(first, album.id);
    await place(first, album.id, [[cells[0]?.id as string, relic as string]]);
    const published = await call(first, "POST", `/albums/${album.id}:publish`, {
      ifMatch: await etagOf(first, album.id),
    });
    expect(published.status, JSON.stringify(published.body)).toBe(200);
    const deleted = await call(first, "DELETE", `/albums/${album.id}`, { ifMatch: await etagOf(first, album.id) });
    expect(deleted.status, JSON.stringify(deleted.body)).toBe(204);
    return { albumId: album.id, itemId: relic as string };
  }

  test("does not block a backfill, and comes back as a draft with its cells", async () => {
    let made = { albumId: "", itemId: "" };
    const h = await scenario({}, { relicNote: true }, async (first) => {
      made = await trashedAlbum(first);
    });
    try {
      const job = await confirm(h, "relic", { note: { [made.itemId]: "注" } });
      expect(job.state, JSON.stringify(job.failure)).toBe("SUCCEEDED");
      const restored = await call(h, "POST", "/trash-entries:batch-restore", {
        body: { entries: [{ kind: "ALBUM", id: made.albumId, deletion_generation: 1 }] },
      });
      expect(restored.body.results[0]).toMatchObject({ status: 200, output: { cleared_cells: [] } });
      expect((await call(h, "GET", `/albums/${made.albumId}`)).body).toMatchObject({ state: "DRAFT" });
      expect(await rows(h, "SELECT item_id FROM albums.cells WHERE album_id = $1", [made.albumId])).toEqual([
        { item_id: made.itemId },
      ]);
    } finally {
      await h.close();
    }
  }, 60_000);

  test("does not block deleting the product, whose cells leave the album", async () => {
    const h = await scenario({}, { relic: false }, async (first) => {
      await trashedAlbum(first);
    });
    try {
      const job = await confirm(h, "relic");
      expect(job.state, JSON.stringify(job.failure)).toBe("SUCCEEDED");
      expect(await rows(h, "SELECT id FROM albums.cells WHERE product_id = 'relic'")).toEqual([]);
    } finally {
      await h.close();
    }
  }, 60_000);
});

describe("an item made from the product's items, on a change that keeps them", () => {
  let h: AlbumsHarness;
  let relicItem: string;
  let deckItem: string;
  beforeAll(async () => {
    h = await scenario({}, { relicNote: true }, async (first) => {
      const [relic] = await makeItems(first, "relic", [{ attributes: { name: "遗" } }]);
      relicItem = relic as string;
      const [deck] = await makeItems(first, "deck", [
        { attributes: { name: "组" }, sources: [{ role: "base", position: null, item_id: relicItem }] },
      ]);
      deckItem = deck as string;
    });
  }, 60_000);
  afterAll(() => h.close());

  test("does not block: the backfilled item stays and so does the item made from it", async () => {
    const job = await confirm(h, "relic", { note: { [relicItem]: "注" } });
    expect(job.state, JSON.stringify(job.failure)).toBe("SUCCEEDED");
    expect(job.result).toMatchObject({ items_affected: 1, items_trashed: 0 });
    const [relic] = await rows(h, "SELECT attributes, deleted_at FROM items.items WHERE id = $1", [relicItem]);
    expect(relic).toMatchObject({ attributes: { name: "遗", note: "注" }, deleted_at: null });
    const links = await rows(h, "SELECT source_item_id FROM items.item_sources WHERE item_id = $1", [deckItem]);
    expect(links).toEqual([{ source_item_id: relicItem }]);
  });
});

describe("an unfinished Job of the product", () => {
  let h: AlbumsHarness;
  let release: () => void;
  beforeAll(async () => {
    control.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    h = await scenario(
      {},
      { powerMax: 50 },
      async (first) => {
        await cardsOf(first, 10, 80);
        const submitted = await call(first, "POST", "/jobs", {
          body: { type: "shelf.card_make", params: { name: "新卡", power: 20 } },
        });
        expect(submitted.status, JSON.stringify(submitted.body)).toBe(202);
      },
      { client: true },
    );
  }, 60_000);
  afterAll(() => h.close());

  test("it refuses while the Job runs and accepts once it has ended", async () => {
    const entry = await entryOf(h, "card");
    const refused = await apply(h, "card", entry.digest);
    expect(refused.body).toMatchObject({ status: 409, code: "PRODUCT_APPLY_BLOCKED" });
    expect(refused.body.holders.map((x: { kind: string }) => x.kind)).toContain("JOB");
    control.gate = null;
    release();
    const [running] = await rows(h, "SELECT id FROM jobs.jobs WHERE type = 'shelf.card_make'");
    await settled(h, running?.id as string);
    const job = await confirm(h, "card");
    expect(job.state, JSON.stringify(job.failure)).toBe("SUCCEEDED");
  });
});

describe("renaming a product and an attribute", () => {
  let h: AlbumsHarness;
  let ids: string[];
  let albumId: string;
  let scheduleId: string;
  beforeAll(async () => {
    h = await scenario({}, { renamed: true }, async (first) => {
      ids = await cardsOf(first, 20, 60, 70);
      const album = await createAlbum(first, "册", [{ name: "一", requirements: [{ product_id: "card", count: 2 }] }]);
      albumId = album.id;
      const cells = await cellsOf(first, album.id);
      await place(first, album.id, [[cells[0]?.id as string, ids[1] as string]]);
      const created = await call(first, "POST", "/schedules", {
        body: {
          name: "补卡",
          rule: { kind: "RECURRING", cron: "0 9 * * *", timezone: "Asia/Shanghai" },
          job: { type: "shelf.card_make", params: { name: "补", power: 1 } },
          condition: { kind: "ITEMS_STOCK_BELOW", product_id: "card", threshold: 5 },
        },
      });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      scheduleId = created.body.id;
      // A run interrupted after its first pages: one item is already under the new names.
      await first.sql.query("UPDATE items.items SET product_id = 'unit', attributes = $2::jsonb WHERE id = $1", [
        ids[2],
        JSON.stringify({ name: "卡70", strength: 70 }),
      ]);
    });
  }, 60_000);
  afterAll(() => h.close());

  test("items, the album's cells and requirements and the schedule's condition follow the new names", async () => {
    expect(await entryOf(h, "card")).toMatchObject({ kind: "RENAME", renamed_to: "unit" });
    const job = await confirm(h, "card");
    expect(job.state, JSON.stringify(job.failure)).toBe("SUCCEEDED");
    expect(job.result).toMatchObject({ kind: "RENAME", items_trashed: 0 });
    const state = await rows(h, "SELECT id, product_id, attributes, grade FROM items.items ORDER BY id");
    expect(state.every((r) => r.product_id === "unit")).toBe(true);
    for (const r of state) {
      const attributes = r.attributes as Record<string, unknown>;
      expect(Object.keys(attributes).sort()).toEqual(["name", "strength"]);
    }
    expect(state.filter((r) => r.grade === "strong")).toHaveLength(2);
    const album = (await call(h, "GET", `/albums/${albumId}`)).body;
    expect(album.slots[0].requirements).toEqual([{ product_id: "unit", count: 2 }]);
    expect((await cellsOf(h, albumId)).map((c) => [c.product_id, c.item?.id ?? null])).toEqual([
      ["unit", ids[1]],
      ["unit", null],
    ]);
    const schedule = (await call(h, "GET", `/schedules/${scheduleId}`)).body;
    expect(schedule.condition).toMatchObject({ product_id: "unit" });
    expect(await rows(h, "SELECT product_id FROM games.products ORDER BY product_id")).toEqual([
      { product_id: "deck" },
      { product_id: "relic" },
      { product_id: "unit" },
    ]);
    expect((await call(h, "GET", "/products/card/changes")).body.items[0]).toMatchObject({ category: "RENAME" });
  });
});

describe("renaming a product that a dropped product's source role still names", () => {
  let h: AlbumsHarness;
  beforeAll(async () => {
    // The first code has the sleeve, whose source role names `card`; the second renames the card to `unit` and no
    // longer declares the sleeve: its stored declaration is retired but still says `card`.
    h = await scenario({ sleeve: true }, { renamed: true }, async (first) => {
      await cardsOf(first, 20, 60);
    });
  }, 60_000);
  afterAll(() => h.close());

  test("the catalog loads and the plan holds the rename and the deletion; both confirm in either order", async () => {
    const entries = (await plan(h)).entries.map((e: { product_id: string; kind: string }) => [e.product_id, e.kind]);
    expect(entries.sort()).toEqual([
      ["card", "RENAME"],
      ["sleeve", "DELETE"],
    ]);
    expect((await call(h, "GET", "/products")).status).toBe(200);
    const renamed = await confirm(h, "card");
    expect(renamed.state, JSON.stringify(renamed.failure)).toBe("SUCCEEDED");
    // The rename is applied while the retired sleeve still names the old id: the catalog still loads.
    const listed = await call(h, "GET", "/products");
    expect(listed.status, JSON.stringify(listed.body)).toBe(200);
    expect((await plan(h)).entries.map((e: { product_id: string }) => e.product_id)).toEqual(["sleeve"]);
    const dropped = await confirm(h, "sleeve");
    expect(dropped.state, JSON.stringify(dropped.failure)).toBe("SUCCEEDED");
    expect((await plan(h)).entries).toEqual([]);
    expect((await call(h, "GET", "/products")).status).toBe(200);
  });
});

describe("recheck", () => {
  let h: AlbumsHarness;
  beforeAll(async () => {
    h = await scenario({}, {}, async (first) => {
      await cardsOf(first, 10);
    });
  }, 60_000);
  afterAll(() => h.close());

  test("a product in the code goes into the plan with its items counted, one the code lacks is refused", async () => {
    expect((await call(h, "POST", "/products/ghost:recheck")).body).toMatchObject({
      status: 422,
      code: "PRODUCT_NOT_FOUND",
    });
    const answer = await call(h, "POST", "/products/card:recheck");
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    expect(answer.body.entries[0]).toMatchObject({ product_id: "card", recheck: true, impact: { items: 1 } });
    const again = await call(h, "POST", "/products/card:recheck");
    expect(again.body).toEqual(answer.body);
    const audit = await rows(h, "SELECT id FROM audit.records WHERE action = 'PRODUCT_RECHECK'");
    expect(audit).toHaveLength(1);
    const job = await confirm(h, "card");
    expect(job.state, JSON.stringify(job.failure)).toBe("SUCCEEDED");
  });
});

test.each(["A", "B"])(
  "a published album permits retiring only unused enum values (stored %s)",
  { timeout: 60_000 },
  async (faction) => {
    let albumId = "";
    let itemId = "";
    const h = await scenario({ faction: true }, { faction: true, retireB: true }, async (first) => {
      const [card] = await makeItems(first, "card", [{ attributes: { name: "卡", power: 18, faction } }]);
      itemId = card as string;
      const album = await createAlbum(first, "阵营册", [
        { name: "一", requirements: [{ product_id: "card", count: 1 }] },
      ]);
      albumId = album.id;
      const cells = await cellsOf(first, albumId);
      await place(first, albumId, [[cells[0]?.id as string, itemId]]);
      const published = await call(first, "POST", `/albums/${albumId}:publish`, {
        ifMatch: await etagOf(first, albumId),
      });
      expect(published.status).toBe(200);
    });
    try {
      const before = await etagOf(h, albumId);
      if (faction === "A") {
        const done = await confirm(h, "card");
        expect(done).toMatchObject({ state: "SUCCEEDED", result: { items_affected: 0, items_trashed: 0 } });
      } else {
        const entry = await entryOf(h, "card");
        expect((await apply(h, "card", entry.digest)).body).toMatchObject({
          status: 409,
          code: "PRODUCT_APPLY_BLOCKED",
        });
      }
      expect(await etagOf(h, albumId)).toBe(before);
      expect((await cellsOf(h, albumId))[0]?.item?.id).toBe(itemId);
    } finally {
      await h.close();
    }
  },
);
