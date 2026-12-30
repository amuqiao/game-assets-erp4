import type { Tx } from "@erp4/platform";
import { defineAssetContract, type ExporterDeclaration, type GameDeclaration } from "@erp4/sdk";
import { expect, test, vi } from "vitest";
import { deliveryProductIssues } from "../../application/asset-pack.ts";
import { applyManifest } from "../../application/commands/apply-manifest.ts";
import { createAlbum } from "../../application/commands/create-album.ts";
import type { AlbumsDeps } from "../../application/deps.ts";
import { albumKind, exporterRows, reservedNameProblems } from "../../application/operators.ts";

const contract = defineAssetContract({
  game_id: "work",
  id: "collection",
  version: 1,
  slots: [
    { name: "vehicle.action", product_id: "image", spec: { width: 20, alpha: "straight" } },
    { name: "vehicle.shop", product_id: "image", spec: { width: 40 } },
  ],
  selections: [
    { position: "vehicle", product_id: "vehicle", outputs: { action: "vehicle.action", shop: "vehicle.shop" } },
  ],
});
const exporter = (
  format: string,
  album_kind: Exclude<ExporterDeclaration["album_kind"], undefined>,
): ExporterDeclaration => ({
  format,
  title: format,
  description: "交付",
  album_kind,
  products: ["chapter"],
  release: { version: "1", formats: ["payload.public", "payload.audit"] },
  export: () => ({ files: [] }),
});
const game = {
  id: "work",
  title: "工作",
  jobs: [],
  products: [
    { id: "chapter" },
    { id: "token" },
    { id: "image", delivery: () => ({ kind: "image", blocks: {} }) },
    {
      id: "vehicle",
      delivery_roles: ["action", "shop"].map((role) => ({ role, source: role })),
      sources: ["action", "shop"].map((role) => ({ role, required: true, product: "image" })),
    },
  ],
  exporters: [
    exporter("payload.public", "LEVELS"),
    exporter("payload.audit", null),
    { format: "memo", title: "备忘", description: "通用", export: () => ({ files: [] }) },
  ],
  asset_contracts: [contract],
} as unknown as GameDeclaration;
const tx = {} as Tx;
function fixture(declaration = game) {
  const insert = vi.fn(async (_tx, album) => ({
    ...album,
    state: "DRAFT",
    revision: 0,
    archives: [],
    content_version: 0,
  }));
  let id = 0;
  const deps = {
    registry: { game: () => declaration },
    store: { insert },
    newId: () => String(++id),
    audit: { record: vi.fn() },
    games: { leftProducts: async () => [], readPlan: async () => ({ entries: [] }) },
  } as unknown as AlbumsDeps;
  return { deps, insert };
}

test("creation purposes are declared by the game and never inferred from product or format names", () => {
  const rows = exporterRows(game);
  expect(rows.map(({ format, album_kind }) => [format, album_kind])).toEqual([
    ["zip", "GENERAL"],
    ["asset-pack", "ASSETS"],
    ["payload.public", "LEVELS"],
    ["payload.audit", null],
    ["memo", "GENERAL"],
  ]);
  const noContract = { ...game, asset_contracts: [] };
  expect(albumKind(noContract, "asset-pack")).toBe("GENERAL");
  expect(albumKind({ ...noContract, products: [] }, "asset-pack")).toBeNull();
});

test("G7 exposes one selectable product with the exact named output specifications", () => {
  const output = exporterRows(game).find((row) => row.format === "asset-pack")?.contracts?.[0];
  expect(output?.slots).toEqual([
    {
      optional: false,
      name: "vehicle",
      product_id: "vehicle",
      outputs: [
        { role: "action", key: "vehicle.action", product_id: "image", spec: { width: 20, alpha: "straight" } },
        { role: "shop", key: "vehicle.shop", product_id: "image", spec: { width: 40 } },
      ],
    },
  ]);
});

test("A2 refuses download-only formats, missing asset contracts and foreign products before persistence", async () => {
  const { deps, insert } = fixture();
  for (const input of [
    { name: "副出口", exporter: "payload.audit", slots: [] },
    { name: "素材漏合同", exporter: "asset-pack", slots: [] },
    {
      name: "混册",
      exporter: "payload.public",
      slots: [{ name: "阶段", requirements: [{ product_id: "token", count: 1 }] }],
    },
  ])
    await expect(createAlbum(tx, deps, "work", input)).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  expect(insert).not.toHaveBeenCalled();
});

test("A2 creates the declared level purpose and a no-contract game's general album", async () => {
  const { deps, insert } = fixture();
  await createAlbum(tx, deps, "work", {
    name: "章节",
    exporter: "payload.public",
    slots: [{ name: "新手", requirements: [{ product_id: "chapter", count: 2 }] }],
  });
  expect(insert).toHaveBeenCalledOnce();
  expect(insert.mock.calls[0]?.[1].cells).toHaveLength(2);
  const free = fixture({ ...game, asset_contracts: [] });
  await createAlbum(tx, free.deps, "work", {
    name: "整理",
    exporter: "asset-pack",
    slots: [{ name: "cover", requirements: [{ product_id: "image", count: 1 }] }],
  });
  expect(free.insert).toHaveBeenCalledOnce();
});

test("A20 cannot create a second level entry through its download format", async () => {
  const { deps, insert } = fixture();
  await expect(
    applyManifest(
      tx,
      deps,
      "work",
      {
        exporter: "payload.audit",
        manifest: { game_id: "work", format: "erp4.slot-manifest/1", pack: "test", slots: [] },
      },
      { validateOnly: false },
    ),
  ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  expect(insert).not.toHaveBeenCalled();
});

test("a formal group rejects multiple creation entries and GENERAL admission", () => {
  expect(reservedNameProblems([game])).toEqual([]);
  expect(
    reservedNameProblems([
      { ...game, exporters: [exporter("payload.public", "LEVELS"), exporter("payload.audit", "LEVELS")] },
    ]),
  ).toEqual([
    expect.stringContaining("multiple album entry points"),
    expect.stringContaining("multiple album entry points"),
  ]);
  expect(
    reservedNameProblems([
      { ...game, exporters: [exporter("payload.public", "GENERAL"), exporter("payload.audit", null)] },
    ]),
  ).toContainEqual(expect.stringContaining("cannot be general"));
});

test("a formal group must expose a primary entry", () => {
  expect(
    reservedNameProblems([{ ...game, exporters: [exporter("payload.public", null), exporter("payload.audit", null)] }]),
  ).toContainEqual(expect.stringContaining("no album entry point"));
});

test("only mapped direct products are offered as extra slots and required keys are protected", () => {
  const row = exporterRows(game).find((r) => r.format === "asset-pack");
  expect(row?.products).toEqual(["image"]);
  const check = (name: string, product_id: string) =>
    deliveryProductIssues(game, [{ name, product_id, path: ["slots", 0] }], contract);
  expect(check("bonus", "image")).toEqual([]);
  expect(check("vehicle", "vehicle")).toEqual([]);
  for (const [name, id] of [
    ["bonus", "vehicle"],
    ["bonus", "chapter"],
    ["vehicle", "image"],
    ["vehicle.shop", "image"],
  ] as const)
    expect(check(name, id)).toMatchObject([{ path: ["slots", 0], code: "NOT_ALLOWED" }]);
});

test("A20 cannot create an incomplete contract even during a preview", async () => {
  const { deps, insert } = fixture();
  await expect(
    applyManifest(
      tx,
      deps,
      "work",
      {
        exporter: "asset-pack",
        manifest: {
          game_id: "work",
          format: "erp4.slot-manifest/1",
          pack: "art",
          contract_digest: contract.digest,
          slots: [],
        },
      },
      { validateOnly: true },
    ),
  ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  expect(insert).not.toHaveBeenCalled();
});
