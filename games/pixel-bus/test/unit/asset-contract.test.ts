import { expect, test } from "vitest";
import guide from "../../builders/frame-v2/frame.json" with { type: "json" };
import { pixelBusGame } from "../../module.ts";

test("the game registers a reusable contract without selected items", () => {
  const declaration = pixelBusGame.asset_contracts?.[0];
  expect(declaration).toBeDefined();
  if (!declaration) throw Error("Missing game contract");
  const slots = declaration.definition.slots;
  expect(slots.some((s) => s.product_id === "level")).toBe(false);
  expect(pixelBusGame.products.find((p) => p.id === "level")?.delivery).toBeUndefined();
  expect(new Set(slots.map((s) => s.name)).size).toBe(slots.length);
  expect(JSON.stringify(slots)).not.toContain("model_image");
  expect(slots.some((s) => s.product_id === "procedural_motion")).toBe(true);
});

test("the contract rejects unusable bake parameters before publishing", () => {
  const contract = pixelBusGame.asset_contracts?.[0];
  if (!contract?.check) throw Error("Missing contract check");
  const id = "10000000-0000-4000-8000-000000000001";
  const sha256 = "b".repeat(64);
  const check = (name: string, details: Record<string, unknown>, slotSpec = {}) => {
    const entry = contract.definition.slots.find((s) => s.name === name);
    if (!entry || !contract.check) throw Error("Missing contract slot");
    return contract.check([
      {
        slot_index: 0,
        cell_id: id,
        slot: { slot_id: id, name, target: name, part: null, variant: 1, spec: { ...entry.spec, ...slotSpec } },
        item: {
          product: entry.product_id,
          item_id: id,
          sha256,
          size_bytes: 321,
          grade: "none",
          title: "test",
          attributes: { production_usage: "production", target_slot: name === "home.title" ? name : "art.border" },
          media_type: "image/png",
          media: { sample_frames: null },
          bake_output: { item: id, model: id, bake: id, source: sha256, sha256, details },
        },
      },
    ]);
  };
  const title = { text: "出发啦", font: sha256, style: "toy", size: [768, 320], bounds: [20, 20, 740, 300] };
  expect(check("home.title", title)).toEqual([]);
  for (const bad of [{ bounds: [0, 20, 740, 300] }, { size: [640, 320] }, { style: "missing" }])
    expect(check("home.title", { ...title, ...bad })).toHaveLength(1);
  // 已发布册上的槽规格无权提供或覆盖凭据。
  expect(check("home.title", title, { model_image: { item: "wrong" } })).toEqual([]);
  expect(check("home.title", {}, { model_image: { details: title } })).toHaveLength(1);
  const { themes, ...geometry } = guide;
  const frame = { theme: "summer", name: "夏天", pattern: "paw", skylineEnd: 98, geometry };
  expect(check("frame.bay.border", frame)).toEqual([]);
  for (const bad of [
    { geometry: { ...geometry, turn: geometry.turn - 1 } },
    { skylineEnd: geometry.skyStart },
    { pattern: "missing" },
  ])
    expect(check("frame.bay.border", { ...frame, ...bad })).toHaveLength(1);
});
