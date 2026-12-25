import { defineGame } from "@erp4/sdk";
import { afterAll, beforeAll, expect, test } from "vitest";
import { asCli, boxProduct, cardProduct, create, deckProduct, GAME, type Harness, openHarness } from "./harness.ts";

let h: Harness;
let parts: ReturnType<Harness["parts"]>;
beforeAll(async () => {
  h = await openHarness();
  parts = h.parts([
    defineGame({
      id: GAME,
      title: "卡牌",
      products: [
        {
          ...cardProduct(),
          review_required: true,
          review_tags: { approved: ["轮廓清晰", "构图协调"], rejected: ["轮廓模糊", "细节过多"] },
        },
        deckProduct,
        boxProduct,
      ],
      jobs: [],
    }),
  ]);
  await asCli(() => h.database.transaction((tx) => parts.service.syncGradeLadders(tx, { regrade: true })));
});
afterAll(() => h.close());
const read = (id: string) => h.database.transaction((tx) => parts.useCases.get(tx, GAME, id));
const decide = (id: string, status: "APPROVED" | "REJECTED", revision: number) =>
  asCli(() =>
    h.database.transaction((tx) => parts.useCases.review(tx, GAME, id, { status, revision, note: "检查主体轮廓" })),
  );

test("candidates remain outside inventory and downstream sources until manual approval", async () => {
  const [id] = await create(h, parts, "card", [{ attributes: { name: "pending" } }]);
  if (id === undefined) throw new Error("Missing test item");
  const row = await read(id);
  expect(row.review).toEqual({ status: "PENDING", revision: 0, note: null, tags: [] });
  expect(row.actions.review).toEqual({ allowed: true });
  const search = (review_status?: "PENDING" | "ALL") =>
    h.database.transaction((tx) =>
      parts.useCases.search(tx, GAME, {
        product_id: "card",
        page: 1,
        page_size: 200,
        ...(review_status ? { review_status } : {}),
      }),
    );
  expect((await search()).items.map((r) => r.id)).not.toContain(id);
  expect((await search("PENDING")).items.map((r) => r.id)).toContain(id);
  await expect(h.database.transaction((tx) => parts.service.requireApproved(tx, GAME, [id]))).rejects.toMatchObject({
    code: "ITEM_NOT_APPROVED",
  });
  await expect(
    create(h, parts, "deck", [
      { attributes: { name: "bad" }, sources: [{ role: "lead", position: null, item_id: id }] },
    ]),
  ).rejects.toMatchObject({ code: "ITEM_NOT_APPROVED" });
  const before = await h.database.transaction((tx) => parts.service.countStock(tx, GAME, { product_id: "card" }));
  const blocked = await h.database.transaction((tx) =>
    parts.service.searchCandidates(
      tx,
      GAME,
      { product_id: "card", page: 1, page_size: 200, review_status: "ALL", sort: ["-created_at"] },
      [],
    ),
  );
  expect(blocked.items.map((item) => item.id)).not.toContain(id);
  await decide(id, "REJECTED", 0);
  await expect(decide(id, "APPROVED", 0)).rejects.toMatchObject({ code: "ITEM_REVIEW_CONFLICT" });
  await decide(id, "APPROVED", 1);
  expect((await read(id)).review).toEqual({ status: "APPROVED", revision: 2, note: "检查主体轮廓", tags: [] });
  expect((await read(id)).actions.review?.allowed).toBe(true);
  expect((await search()).items.map((r) => r.id)).toContain(id);
  expect(await h.database.transaction((tx) => parts.service.countStock(tx, GAME, { product_id: "card" }))).toBe(
    before + 1,
  );
  await expect(h.database.transaction((tx) => parts.service.requireApproved(tx, GAME, [id]))).resolves.toBeUndefined();
  await create(h, parts, "deck", [
    { attributes: { name: "accepted" }, sources: [{ role: "lead", position: null, item_id: id }] },
  ]);
  await decide(id, "REJECTED", 2);
  expect((await read(id)).review).toMatchObject({ status: "REJECTED", revision: 3 });
  expect((await search()).items.map((r) => r.id)).not.toContain(id);
  await expect(h.database.transaction((tx) => parts.service.requireApproved(tx, GAME, [id]))).rejects.toMatchObject({
    code: "ITEM_NOT_APPROVED",
  });
  await decide(id, "APPROVED", 3);
  await expect(h.database.transaction((tx) => parts.service.requireApproved(tx, GAME, [id]))).resolves.toBeUndefined();
  const audit = await h.database.pool.query(
    "SELECT action FROM audit.records WHERE object_id = $1 AND action = 'ITEM_REVIEW'",
    [id],
  );
  expect(audit.rowCount).toBe(4);
});

test("concurrent decisions serialize on revision", async () => {
  const [id] = await create(h, parts, "card", [{ attributes: { name: "racing" } }]);
  if (id === undefined) throw new Error("Missing test item");
  const results = await Promise.allSettled([decide(id, "APPROVED", 0), decide(id, "REJECTED", 0)]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
  expect((await read(id)).review?.revision).toBe(1);
});

test("review rejects ordinary products, absent items and deleted candidates", async () => {
  const [ordinary] = await create(h, parts, "box", [{ attributes: { name: "ordinary" } }]);
  if (ordinary === undefined) throw new Error("Missing test item");
  expect((await read(ordinary)).review).toBeUndefined();
  await expect(decide(ordinary, "APPROVED", 0)).rejects.toMatchObject({ code: "ITEM_REVIEW_NOT_REQUIRED" });
  await expect(decide("0193a000-0000-7000-8000-000000abc123", "APPROVED", 0)).rejects.toMatchObject({
    code: "NOT_FOUND",
  });
  const [deleted] = await create(h, parts, "card", [{ attributes: { name: "deleted" } }]);
  if (deleted === undefined) throw new Error("Missing test item");
  await asCli(() => h.database.transaction((tx) => parts.useCases.deleteItem(tx, GAME, deleted)));
  await expect(decide(deleted, "APPROVED", 0)).rejects.toMatchObject({ code: "ITEM_DELETED" });
});

test("external imports start pending and source validation also applies to imports", async () => {
  const request = {
    game_id: GAME,
    metadata: { product_id: "card", attributes: { name: "external" }, sources: [], import_key: "review-external" },
    content: { bytes: new TextEncoder().encode("external pixels"), media_type: "image/png" },
    report: null,
  };
  const prepared = await asCli(() => h.database.transaction((tx) => parts.useCases.prepareImport(tx, request)));
  await parts.service.putBlob(request.content.bytes, request.content.media_type);
  const imported = await asCli(() =>
    h.database.transaction((tx) => parts.useCases.commitImport(tx, request, prepared)),
  );
  expect((await read(imported.id)).review).toEqual({ status: "PENDING", revision: 0, note: null, tags: [] });
  const badSource = {
    ...request,
    metadata: {
      product_id: "deck",
      attributes: { name: "unselected art" },
      import_key: "review-source",
      sources: [{ role: "lead", position: null, item_id: imported.id }],
    },
    content: { ...request.content, media_type: "application/json" },
  };
  const unready = await asCli(() => h.database.transaction((tx) => parts.useCases.prepareImport(tx, badSource)));
  await expect(
    asCli(() => h.database.transaction((tx) => parts.useCases.commitImport(tx, badSource, unready))),
  ).rejects.toMatchObject({ code: "ITEM_NOT_APPROVED" });
});

test("references can be browsed but cannot be adopted or used in production", async () => {
  const [id] = await create(
    h,
    parts,
    "card",
    [{ reference_only: true, attributes: { name: "reference" } }],
    "0193a000-0000-7000-8000-000000abc123",
  );
  if (!id) throw new Error("Missing test item");
  expect((await read(id)).review).toEqual({ status: "REFERENCE", revision: 0, note: null, tags: [] });
  const page = await h.database.transaction((tx) =>
    parts.useCases.search(tx, GAME, { product_id: "card", page: 1, page_size: 20, review_status: "REFERENCE" }),
  );
  expect(page.items.find((item) => item.id === id)?.actions.review?.allowed).toBe(false);
  await expect(decide(id, "APPROVED", 0)).rejects.toMatchObject({ code: "ITEM_REVIEW_FINAL" });
  await expect(h.database.transaction((tx) => parts.service.requireApproved(tx, GAME, [id]))).rejects.toMatchObject({
    code: "ITEM_NOT_APPROVED",
  });
});

test("decision tags are validated and stored atomically with audit", async () => {
  const [id] = await create(h, parts, "card", [{ attributes: { name: "tagged" } }]);
  if (!id) throw Error("Missing item");
  const review = (input: unknown) =>
    asCli(() =>
      h.database.transaction((tx) =>
        parts.useCases.review(tx, GAME, id, input as Parameters<typeof parts.useCases.review>[3]),
      ),
    );
  for (const input of [
    { status: "REFERENCE", revision: 0 },
    { status: "APPROVED", revision: 0, tags: ["轮廓模糊"] },
    { status: "REJECTED", revision: 0, tags: ["轮廓模糊", "轮廓模糊"] },
    { status: "REJECTED", revision: 0, tags: [" 轮廓模糊"] },
  ])
    await expect(review(input)).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  expect((await read(id)).review).toMatchObject({ status: "PENDING", revision: 0, tags: [] });
  await review({ status: "REJECTED", revision: 0, tags: ["轮廓模糊"], note: "需另出一张" });
  expect((await read(id)).review).toEqual({ status: "REJECTED", revision: 1, tags: ["轮廓模糊"], note: "需另出一张" });
  const audit = await h.database.pool.query(
    "SELECT after FROM audit.records WHERE object_id=$1 AND action='ITEM_REVIEW'",
    [id],
  );
  expect(audit.rows[0]?.after.tags).toEqual(["轮廓模糊"]);
});

test("reference creation requires an eligible product and a producing job", async () => {
  await expect(
    create(h, parts, "card", [{ reference_only: true, attributes: { name: "no job" } }]),
  ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  await expect(
    create(
      h,
      parts,
      "box",
      [{ reference_only: true, attributes: { name: "no review" } }],
      "0193a000-0000-7000-8000-000000abc123",
    ),
  ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
});
