import { expect, test } from "vitest";
import { z } from "zod";
import { contractProblems, defineAssetContract } from "../../src/asset-contract.ts";
import type { PackCell } from "../../src/asset-pack/build.ts";
import { defineGame, type GameDeclaration } from "../../src/game.ts";

const slot = { name: "cover", product_id: "picture", spec: { width: 50, alpha: true } };
const spec = {
  game_id: "example",
  id: "skin",
  version: 1,
  slots: [slot],
  selections: [{ position: "cover", product_id: "picture", outputs: { main: "cover" } }],
};
const contract = defineAssetContract(spec);
const cell: PackCell = {
  slot_index: 0,
  cell_id: "c",
  slot: { slot_id: "s", name: slot.name, target: slot.name, part: null, variant: 1, spec: slot.spec },
  item: {
    item_id: "i",
    product: slot.product_id,
    title: "cover",
    grade: "",
    attributes: {},
    media_type: "image/png",
    media: { sample_frames: null },
    sha256: "a".repeat(64),
    size_bytes: 45,
  },
};
test("stable binding excludes selection but separates games, versions and slot requirements", () => {
  expect(defineAssetContract({ ...spec, slots: [{ ...slot, spec: { alpha: true, width: 50 } }] }).digest).toBe(
    contract.digest,
  );
  for (const diff of [{ game_id: "another" }, { version: 2 }, { slots: [{ ...slot, product_id: "other" }] }])
    expect(defineAssetContract({ ...spec, ...diff }).digest).not.toBe(contract.digest);
  for (const diff of [
    { slots: [] },
    { selections: [{ position: "invalid/key", product_id: "picture", outputs: { main: slot.name } }] },
    { slots: [slot, slot] },
    { version: 0 },
    { jpeg: { key: "unknown", quality: 80 } },
  ])
    expect(() => defineAssetContract({ ...spec, ...diff })).toThrow();
});
test("registered roles are exact while extra slots and per-item receipts are independent", () => {
  const extra = { ...cell, slot: { ...cell.slot, name: "extra" } };
  expect(contractProblems(contract, [cell, extra])).toEqual([]);
  expect(
    contractProblems(contract, [{ ...cell, slot: { ...cell.slot, spec: { ...slot.spec, receipt: "b" } } }]),
  ).toEqual([]);
  for (const cells of [
    [],
    [extra],
    [cell, cell],
    [{ ...cell, item: { ...cell.item, product: "wrong" } }],
    ...[
      { target: "other" },
      { variant: 2 },
      { part: "other" },
      { spec: {} },
      { spec: { width: 50, alpha: false } },
    ].map((diff) => [{ ...cell, slot: { ...cell.slot, ...diff } }]),
  ])
    expect(contractProblems(contract, cells)).toMatchObject([{ code: "CONTRACT_SLOT_INVALID" }]);
});

test("assembly rejects mismatched outputs before any draft can be created", () => {
  const slot_spec = { schema: z.strictObject({ width: z.number(), alpha: z.boolean() }) };
  const picture = { id: "picture", delivery: () => ({}), slot_spec };
  const source = { role: "art", product: "picture", required: true };
  const skin = {
    id: "skin",
    sources: [source],
    delivery_roles: [{ role: "poster", source: "art" }],
    slot_spec: { schema: z.strictObject({ outputs: z.strictObject({ poster: slot_spec.schema }) }) },
  };
  const assemble = (
    product: object,
    outputs: Record<string, string>,
    product_id = "skin",
    output: Omit<typeof slot, "spec"> & { spec: Record<string, unknown> } = slot,
  ) =>
    defineGame({
      id: spec.game_id,
      title: "交付测试",
      jobs: [],
      products: product_id === "picture" ? [product] : [picture, product],
      asset_contracts: [
        defineAssetContract({ ...spec, slots: [output], selections: [{ position: "main", product_id, outputs }] }),
      ],
    } as unknown as GameDeclaration);
  const binding = { poster: slot.name };
  expect(() => assemble(skin, binding)).not.toThrow();
  expect(() => assemble(picture, { main: slot.name }, "picture")).not.toThrow();
  expect(() => assemble(picture, binding, "picture")).toThrow(/main/);
  expect(() => assemble(skin, { other: slot.name })).toThrow(/main/);
  expect(() => assemble(skin, binding, "skin", { ...slot, spec: { width: 32, alpha: "no" } })).toThrow(/cover/);
  for (const invalid of [
    { ...skin, delivery: picture.delivery },
    { ...skin, delivery_roles: [...skin.delivery_roles, ...skin.delivery_roles] },
    { ...skin, sources: [] },
    ...[{ product: "skin" }, { required: false }, { many: { min: 1, max: 2 } }].map((change) => ({
      ...skin,
      sources: [{ ...source, ...change }],
    })),
  ])
    expect(() => assemble(invalid, binding)).toThrow(/main/);
});

test("two direct positions cannot require the same item", () => {
  const repeated = defineAssetContract({
    ...spec,
    selections: [...spec.selections, { position: "other", product_id: "picture", outputs: { main: "cover" } }],
  });
  expect(() =>
    defineGame({
      id: spec.game_id,
      title: "交付测试",
      jobs: [],
      products: [{ id: "picture", delivery: () => ({}) }],
      asset_contracts: [repeated],
    } as unknown as GameDeclaration),
  ).toThrow(/repeated direct output/);
});
