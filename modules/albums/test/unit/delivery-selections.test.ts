import { contractPositions, defineAssetContract, type ProductDeclaration } from "@erp4/sdk";
import type { PackCell } from "@erp4/sdk/asset-pack";
import { expect, test } from "vitest";
import { type DeliverySource, expandDeliverySelections } from "../../application/delivery-selections.ts";

const contract = defineAssetContract({
  game_id: "test",
  id: "art",
  version: 2,
  slots: ["a.drive", "b.drive", "shared.shine"].map((name) => ({ name, product_id: "image", spec: {} })),
  selections: ["a", "b"].map((position) => ({
    position,
    product_id: "skin",
    outputs: { drive: position + ".drive", shine: "shared.shine" },
  })),
});
const products: ProductDeclaration[] = [
  {
    id: "image",
    title: "图片",
    attributes: [],
    title_attribute: "name",
    media: { content: ["image/png"] },
    delivery: () => ({ kind: "json", blocks: {} }),
  },
  {
    id: "skin",
    title: "外观",
    attributes: [],
    title_attribute: "name",
    media: { content: ["application/json"] },
    delivery_roles: ["drive", "shine"].map((role) => ({ role, source: role })),
    sources: ["drive", "shine"].map((role) => ({ role, title: role, product: "image", required: true })),
  },
];
const item = (id: string, product = "image"): PackCell["item"] => ({
  item_id: id,
  product,
  title: id,
  grade: "none",
  attributes: {},
  media_type: "image/png",
  media: { sample_frames: null },
  sha256: "a".repeat(64),
  size_bytes: 1,
});
function fixture() {
  const selected = contractPositions(contract, products).map(
    ({ slot }, i): PackCell => ({
      slot_index: i,
      cell_id: "c" + i,
      slot: { slot_id: "s" + i, name: slot.name, target: slot.name, part: null, variant: 1, spec: slot.spec },
      item: item(slot.name, "skin"),
    }),
  );
  const sources = new Map<string, DeliverySource[]>(
    ["a", "b"].map((id) => [
      id,
      [
        { role: "drive", position: null, item_id: id + ".drive" },
        { role: "shine", position: null, item_id: "shine" },
      ],
    ]),
  );
  const items = new Map(["a.drive", "b.drive", "shine", "other"].map((id) => [id, item(id)]));
  return {
    selected,
    sources,
    items,
    expand: () => expandDeliverySelections(contract, selected, products, sources, items),
  };
}
test("explicit shared output is emitted once while both consumers keep the same real leaf", () => {
  const result = fixture().expand();
  expect(result.problems).toEqual([]);
  expect(result.cells.map((c) => c.slot.name).sort()).toEqual(["a.drive", "b.drive", "shared.shine"]);
  expect(result.selections.map((s) => s.outputs.find((o) => o.role === "shine")?.item_id)).toEqual(["shine", "shine"]);
  expect(result.cells.find((c) => c.slot.name === "shared.shine")?.slot.slot_id).toBe("s0");
});
test("shared output cannot silently diverge and missing or nested leaves are located to the chosen product", () => {
  const diverged = fixture();
  const links = diverged.sources.get("b");
  if (!links?.[1]) throw Error("Missing fixture source");
  links[1] = { ...links[1], item_id: "other" };
  expect(diverged.expand().problems).toMatchObject([{ cell_id: "c1", code: "CONTRACT_SELECTION_INVALID" }]);
  for (const mutate of [
    (f: ReturnType<typeof fixture>) => f.items.delete("a.drive"),
    (f: ReturnType<typeof fixture>) => f.items.set("a.drive", item("a.drive", "skin")),
    (f: ReturnType<typeof fixture>) => f.sources.set("a", [{ role: "drive", position: 0, item_id: "a.drive" }]),
  ]) {
    const f = fixture();
    mutate(f);
    expect(f.expand().problems[0]).toMatchObject({ cell_id: "c0", code: "CONTRACT_SELECTION_INVALID" });
  }
});

test("extra direct items ship without adding choices and cannot shadow outputs or hide composites", () => {
  for (const [name, product, valid] of [
    ["bonus", "image", true],
    ["shared.shine", "image", false],
    ["bonus", "skin", false],
  ] as const) {
    const f = fixture();
    const first = f.selected[0];
    if (!first) throw Error("Missing fixture");
    f.selected.push({
      ...first,
      cell_id: "extra",
      slot: { ...first.slot, name, target: name, slot_id: "extra", spec: null },
      item: item("extra", product),
    });
    const result = f.expand();
    if (valid) {
      expect(result.problems).toEqual([]);
      expect(result.cells.map((c) => c.slot.name)).toContain(name);
      expect(result.cells.filter((c) => c.slot.reserve).map((c) => c.slot.name)).toEqual([name]);
      expect(result.selections).toHaveLength(2);
    } else expect(result.problems).toMatchObject([{ cell_id: "extra", code: "CONTRACT_SELECTION_INVALID" }]);
  }
});

test("empty direct positions retain their identities and cannot hide a required choice", () => {
  const names = ["cover", "icon", "required"];
  const direct = defineAssetContract({
    game_id: "test",
    id: "direct",
    version: 1,
    slots: names.map((name) => ({ name, product_id: "image", spec: {} })),
    selections: names.map((position) => ({
      position,
      product_id: "image",
      outputs: { main: position },
      optional: position !== "required",
    })),
  });
  const result = expandDeliverySelections(direct, [], products, new Map(), new Map());
  expect(result.cells).toEqual([]);
  expect(result.problems).toMatchObject([
    { code: "CONTRACT_SELECTION_INVALID", message: expect.stringContaining("required") },
  ]);
  expect(result.selections).toEqual(
    ["cover", "icon"].map((position) => ({ position, product_id: "image", item_id: null, outputs: [] })),
  );
});
