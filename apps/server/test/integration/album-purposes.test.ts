import { defineExporter } from "@erp4/sdk";
import { afterAll, beforeAll, expect, test } from "vitest";
import { type AlbumsHarness, call, openAlbumsHarness, shelfGame } from "./albums-harness.ts";

let h: AlbumsHarness;
const formats = ["payload.primary", "payload.proof"];
const exporters = formats.map((format, index) =>
  defineExporter({
    format,
    title: format,
    description: "一组双包",
    album_kind: index === 0 ? "LEVELS" : null,
    release: { version: "1", formats },
    products: ["skin"],
    export: () => ({ files: [] }),
  }),
);
beforeAll(async () => {
  h = await openAlbumsHarness({ games: [shelfGame({ slotted: true, exporters })] });
});
afterAll(() => h.close());

test("G7 advertises one level creation entry and read-only proof; A2 and A20 enforce the same contract", async () => {
  const listed = await call(h, "GET", "/exporters");
  expect(listed.status).toBe(200);
  expect(
    listed.body.items.map((row: { format: string; album_kind: string | null }) => [row.format, row.album_kind]),
  ).toEqual([
    ["zip", "GENERAL"],
    ["asset-pack", null],
    ["payload.primary", "LEVELS"],
    ["payload.proof", null],
  ]);
  const rejected = await call(h, "POST", "/albums", {
    body: { name: "副包误建", exporter: "payload.proof", slots: [] },
  });
  expect(rejected.status).toBe(422);
  expect(rejected.body).toMatchObject({
    code: "VALIDATION_FAILED",
    errors: [{ pointer: "/exporter", code: "NOT_ALLOWED" }],
  });
  const mixed = await call(h, "POST", "/albums", {
    body: {
      name: "混入别的产品",
      exporter: "payload.primary",
      slots: [{ name: "阶段", requirements: [{ product_id: "card", count: 1 }] }],
    },
  });
  expect(mixed.status).toBe(422);
  const projected = await call(h, "POST", "/albums:apply-manifest", {
    body: {
      exporter: "payload.proof",
      manifest: {
        format: "erp4.slot-manifest/1",
        game_id: "shelf",
        pack: "bad.proof",
        slots: [{ name: "stage", product_id: "skin", spec: { max_height: 64 } }],
      },
    },
  });
  expect(projected.status).toBe(422);
  const before = await call(h, "GET", "/albums");
  expect(before.body.total).toBe(0);
  const created = await call(h, "POST", "/albums", {
    body: {
      name: "分阶段主册",
      exporter: "payload.primary",
      slots: [
        { name: "简单", requirements: [{ product_id: "skin", count: 2 }] },
        { name: "入门", requirements: [{ product_id: "skin", count: 3 }] },
      ],
    },
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  expect(created.body.slots.map((s: { name: string; requirements: unknown }) => [s.name, s.requirements])).toEqual([
    ["简单", [{ product_id: "skin", count: 2 }]],
    ["入门", [{ product_id: "skin", count: 3 }]],
  ]);
  expect(created.body.release_formats).toEqual(formats);
  if (!created.etag) throw Error("Missing creation ETag");
  const edit = await call(h, "POST", `/albums/${created.body.id}:set-slots`, {
    ifMatch: created.etag,
    body: {
      slots: created.body.slots.map((s: { id: string; name: string }) => ({
        id: s.id,
        name: s.name,
        requirements: [{ product_id: "card", count: 2 }],
      })),
    },
  });
  expect(edit.status).toBe(422);
  expect((await call(h, "GET", `/albums/${created.body.id}`)).body.slots).toEqual(created.body.slots);
});

test("A20 remains available for independent non-contract asset production", async () => {
  const manifest = {
    format: "erp4.slot-manifest/1",
    game_id: "shelf",
    pack: "independent",
    slots: [{ name: "asset", product_id: "skin", spec: { max_height: 64 } }],
  };
  const applied = await call(h, "POST", "/albums:apply-manifest", { body: { exporter: "zip", manifest } });
  expect(applied.status, JSON.stringify(applied.body)).toBe(201);
  expect(applied.body.album.slots).toHaveLength(1);
});
