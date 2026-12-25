import type { DirectSource, SnapshotItem } from "@erp4/mod-items";
import { AppError, type Tx } from "@erp4/platform";
import type { Condition, GameDeclaration } from "@erp4/sdk";
import { expect, test, vi } from "vitest";
import { z } from "zod";
import * as publishing from "../../application/commands/publish-album.ts";
import type { AlbumsDeps } from "../../application/deps.ts";
import { reservedNameProblems } from "../../application/operators.ts";
import type { AlbumRecord, CellRecord, SlotRecord } from "../../application/ports.ts";
import { commitRelease } from "../../application/release.ts";
import { lockReview, reviewAlbum } from "../../application/review.ts";

const tx = {} as Tx;
const at = new Date("2026-11-29T00:00:00Z");

function fixture() {
  const policy = { version: "test/1", formats: ["test"] };
  let conditions: Condition[] = [];
  let frozen: { product_id: string; renamed_to: null }[] = [];
  let declaration = { id: "skin", media: { content: ["application/json"] } };
  const game = {
    id: "test",
    title: "测试",
    jobs: [],
    products: [
      {
        id: "skin",
        title: "外观",
        attributes: [],
        title_attribute: "name",
        media: { content: ["application/json"] },
        slot_spec: { schema: z.object({}), conditions: () => conditions },
      },
      { id: "image", title: "图片", attributes: [], title_attribute: "name", media: { content: ["image/png"] } },
    ],
    exporters: [{ format: "test", title: "测试包", products: ["skin"], album_kind: "LEVELS", release: policy }],
  } as unknown as GameDeclaration;
  const album: AlbumRecord = {
    id: "album",
    game_id: game.id,
    name: "册",
    exporter: "test",
    manifest: null,
    content_version: 1,
    archives: [],
    state: "DRAFT",
    revision: 1,
    published_at: null,
    created_at: at,
    updated_at: at,
    deleted_at: null,
  };
  const slots: SlotRecord[] = [
    {
      id: "slot",
      name: "body",
      position: 0,
      spec: {},
      state: "ACTIVE",
      title: null,
      brief: null,
      target: "body",
      part: null,
      variant: 1,
    },
  ];
  const cells: CellRecord[] = [{ id: "cell", slot_id: "slot", product_id: "skin", item_id: "chosen", ordinal: 0 }];
  const item = (id: string, product_id: string): SnapshotItem => ({
    id,
    product_id,
    title: id,
    grade: "none",
    recommended: false,
    attributes: { name: id },
    content: { sha256: "a".repeat(64), media_type: "application/json", size_bytes: 1 },
    deleted_at: null,
  });
  const items = new Map([item("chosen", "skin"), item("leaf", "image")].map((i) => [i.id, i]));
  const sources: DirectSource[] = [{ item_id: "chosen", role: "drive", position: null, source_item_id: "leaf" }];
  const locks: { kind: "products" | "items"; ids: readonly string[] }[] = [];
  const deps = {
    registry: { game: () => game },
    store: { slots: async () => slots, cells: async () => cells },
    games: {
      leftProducts: async () => [],
      readPlan: async () => ({ entries: frozen }),
      declaredProduct: () => declaration,
      lockProducts: async (_tx: Tx, _game: string, ids: string[]) => {
        locks.push({ kind: "products", ids });
        if (frozen.length) throw new AppError("PRODUCT_FROZEN");
      },
    },
    items: {
      directSources: async () => sources,
      snapshotItems: async (_tx: Tx, _game: string, ids: string[]) => ids.flatMap((id) => items.get(id) ?? []),
      requireApproved: async () => {},
      lockAlive: async (_tx: Tx, _game: string, ids: string[]) => {
        locks.push({ kind: "items", ids });
        return ids.flatMap((id) => {
          const found = items.get(id);
          return found?.deleted_at === null ? [{ id, product_id: found.product_id }] : [];
        });
      },
    },
  } as unknown as AlbumsDeps;
  return {
    album,
    slots,
    cells,
    items,
    sources,
    policy,
    game,
    deps,
    locks,
    setConditions: (value: Condition[]) => {
      conditions = value;
    },
    freeze: () => {
      frozen = [{ product_id: "skin", renamed_to: null }];
    },
    changeDeclaration: () => {
      declaration = { ...declaration, media: { content: ["image/png"] } };
    },
    review: () => reviewAlbum(tx, deps, album),
  };
}

test("review notes follow selected cells, bind the digest and do not change the protected items", async () => {
  const f = fixture();
  const clean = await f.review();
  expect(clean.notes).toEqual([]);
  const note = vi.fn((attributes: Readonly<Record<string, unknown>>) =>
    attributes.name === "chosen" ? "待核对" : null,
  );
  for (const product of f.game.products) Object.assign(product, { album_review_note: note });
  const review = await f.review();
  expect(review.notes).toEqual([{ cell_id: "cell", message: "待核对" }]);
  expect(note).toHaveBeenCalledExactlyOnceWith({ name: "chosen" });
  expect(review.digest).not.toBe(clean.digest);
  expect(review.itemIds).toEqual(clean.itemIds);
  await lockReview(tx, f.deps, "test", review);
  for (const cell of f.cells) Object.assign(cell, { item_id: null });
  expect((await f.review()).notes).toEqual([]);
});

test("review digest binds content version, selection, order, actual conditions, dependency content, roles and release rules", async () => {
  const mutations: ((f: ReturnType<typeof fixture>) => void)[] = [
    (f) => {
      Object.assign(f.album, { content_version: f.album.content_version + 1 });
    },
    (f) => {
      f.cells[0] = { ...f.cells[0]!, item_id: null };
    },
    (f) => {
      f.cells[0] = { ...f.cells[0]!, ordinal: 1 };
    },
    (f) => {
      f.slots[0] = { ...f.slots[0]!, target: "new-target" };
    },
    (f) => f.setConditions([{ attribute: "size", op: "EQ", value: 7 }]),
    (f) => {
      f.items.set("leaf", {
        ...f.items.get("leaf")!,
        content: { sha256: "b".repeat(64), media_type: "image/png", size_bytes: 2 },
      });
    },
    (f) => {
      f.items.set("leaf", { ...f.items.get("leaf")!, attributes: { width: 22 } });
    },
    (f) => {
      f.items.set("leaf", { ...f.items.get("leaf")!, bake_output: { role: "drive", scale: 2 } });
    },
    (f) => {
      f.items.set("leaf", { ...f.items.get("leaf")!, deleted_at: at });
    },
    (f) => {
      f.items.delete("leaf");
    },
    (f) => {
      f.sources[0] = { ...f.sources[0]!, role: "display" };
    },
    (f) => {
      f.policy.version = "test/2";
    },
    (f) => {
      f.policy.formats.push("proof");
    },
    (f) => f.changeDeclaration(),
    (f) => f.freeze(),
  ];
  for (const mutate of mutations) {
    const f = fixture();
    const before = await f.review();
    mutate(f);
    expect((await f.review()).digest).not.toBe(before.digest);
  }
});

test("review includes every selected product and source, reads empty and published albums, and ignores unrelated timestamps", async () => {
  const f = fixture();
  const before = await f.review();
  expect(before.productIds).toEqual(["image", "skin"]);
  expect(before.itemIds).toEqual(["chosen", "leaf"]);
  Object.assign(f.album, { updated_at: new Date("2026-12-01T00:00:00Z") });
  expect((await f.review()).digest).toBe(before.digest);
  Object.assign(f.album, { state: "PUBLISHED" });
  expect((await f.review()).digest).not.toBe(before.digest);
  f.cells[0] = { ...f.cells[0]!, item_id: null };
  f.sources.length = 0;
  expect(await f.review()).toMatchObject({ productIds: ["skin"], itemIds: [] });
});

test("review canonicalizes source query order and object keys while retaining source positions", async () => {
  const f = fixture();
  f.sources.push({ item_id: "chosen", role: "detail", position: 0, source_item_id: "leaf" });
  const before = await f.review();
  f.sources.reverse();
  expect((await f.review()).digest).toBe(before.digest);
  f.sources[0] = { ...f.sources[0]!, position: 1 };
  expect((await f.review()).digest).not.toBe(before.digest);
});

test("lockReview takes deduplicated product locks before item locks and refuses lost or frozen dependencies", async () => {
  const f = fixture();
  const review = await f.review();
  await lockReview(tx, f.deps, "test", {
    ...review,
    productIds: ["skin", "image", "skin"],
    itemIds: ["leaf", "chosen", "leaf"],
  });
  expect(f.locks).toEqual([
    { kind: "products", ids: ["image", "skin"] },
    { kind: "items", ids: ["chosen", "leaf"] },
  ]);
  f.items.delete("leaf");
  await expect(lockReview(tx, f.deps, "test", review)).rejects.toMatchObject({ code: "ITEM_CONTENT_MISSING" });
  f.locks.length = 0;
  f.freeze();
  await expect(lockReview(tx, f.deps, "test", review)).rejects.toMatchObject({ code: "PRODUCT_FROZEN" });
  expect(f.locks).toEqual([{ kind: "products", ids: ["image", "skin"] }]);
});

test("the final transaction only rechecks database facts and does not run media validation", async () => {
  const f = fixture();
  const review = await f.review();
  const readBlob = vi.fn(async () => {
    throw Error("Blob access while locked");
  });
  const check = vi.spyOn(publishing, "checkDraft");
  const recordRelease = vi.fn();
  const claim = vi.fn();
  const deps = {
    ...f.deps,
    archives: { ...f.deps.archives, claim },
    items: { ...f.deps.items, readBlob },
    store: {
      ...f.deps.store,
      lock: async () => f.album,
      recordRelease,
      update: async () => ({ ...f.album, revision: 2 }),
    },
    audit: { ...f.deps.audit, record: async () => {} },
  };
  try {
    const result = await commitRelease(
      tx,
      deps,
      "test",
      { album_id: f.album.id, review_digest: review.digest },
      { album_revision: 2, rule_version: f.policy.version, published_at: at.toISOString() },
      { review, archives: [{ format: "test", size: 2, sha256: "c".repeat(64) }] },
    );
    expect(result.album_revision).toBe(2);
    expect(recordRelease).toHaveBeenCalledOnce();
    // 先锁台账行并置空，再登记修订（ADR-0026「正式发布与撤回」）。
    expect(claim).toHaveBeenCalledWith(tx, ["c".repeat(64)]);
    expect(claim.mock.invocationCallOrder[0]).toBeLessThan(recordRelease.mock.invocationCallOrder[0] as number);
    expect(check).not.toHaveBeenCalled();
    expect(readBlob).not.toHaveBeenCalled();
  } finally {
    check.mockRestore();
  }
});

test("release groups require reciprocal format membership and one rules version", () => {
  const { game } = fixture();
  expect(reservedNameProblems([game])).toEqual([]);
  const single = game.exporters?.[0];
  if (!single) throw new Error("Fixture exporter missing");
  const first = { ...single, release: { version: "1", formats: ["test", "other"] } };
  const second = { ...first, format: "other", album_kind: null };
  expect(reservedNameProblems([{ ...game, exporters: [first] }])).toHaveLength(1);
  expect(reservedNameProblems([{ ...game, exporters: [first, second] }])).toEqual([]);
  expect(
    reservedNameProblems([
      { ...game, exporters: [first, { ...second, release: { ...second.release, version: "2" } }] },
    ]),
  ).toHaveLength(2);
});
