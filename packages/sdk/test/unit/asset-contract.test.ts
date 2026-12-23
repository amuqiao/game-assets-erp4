import { expect, test } from "vitest";
import { contractProblems, defineAssetContract } from "../../src/asset-contract.ts";
import type { PackCell } from "../../src/asset-pack/build.ts";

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
