import { type ChildCall, runJob, type StubOutcome } from "@erp4/sdk/testing";
import { expect, test } from "vitest";
import { pixelBusGame } from "../../module.ts";
import { sheetCompose } from "../../src/server/skin/sheet-compose.ts";

const game = pixelBusGame;
const generation = {
  label: "bus",
  style: "style-1",
  prompt: "consistent toys",
  assembly: "bus",
  derived_from_reference: ["ref-1"],
  cells: [
    { target_slot: "bus.hood", prompt: "hood" },
    { target_product: "ui_image", target_slot: "ui.play", prompt: "play" },
  ],
};
const ui = {
  targets: [
    { target_slot: "ui.play", frame_width: 64, frame_height: 64, slice: { top: 0, right: 0, bottom: 0, left: 0 } },
  ],
};
const produced = (ids: string[]): StubOutcome => ({ result: { items: ids.map((item_id) => ({ item_id })) } });
const run = (params: Record<string, unknown>, stubs: Record<string, (call: ChildCall) => StubOutcome>) =>
  runJob(game, sheetCompose.type, params, { stubs });
const stubs = {
  "pixel_bus.asset_sheet_generate": () => produced(["sheet-1"]),
  "pixel_bus.asset_sheet_slice": () => produced(["skin-1"]),
  "pixel_bus.asset_sheet_slice_ui": () => produced(["ui-1"]),
};
test("one original feeds both product cuts and all design references survive", async () => {
  const result = await run({ image: generation, ui }, stubs);
  expect(result.submitted.map((c) => c.type)).toEqual(Object.keys(stubs));
  expect(result.submitted[0]?.params).toMatchObject({ assembly: "bus", derived_from_reference: ["ref-1"] });
  expect(result.submitted.slice(1).map((c) => c.params.sliced_from)).toEqual(["sheet-1", "sheet-1"]);
  expect(result.result).toMatchObject({
    sheet: { item_id: "sheet-1" },
    cuts: [
      { product: "skin_image", item_ids: ["skin-1"] },
      { product: "ui_image", item_ids: ["ui-1"] },
    ],
  });
  expect(sheetCompose.queue).toBe("jobs.compute_orchestration");
});
test("only the products in the design are cut", async () => {
  const result = await run({ image: { ...generation, cells: [generation.cells[0]] } }, stubs);
  expect(result.submitted.map((c) => c.type)).toEqual([
    "pixel_bus.asset_sheet_generate",
    "pixel_bus.asset_sheet_slice",
  ]);
});
test("UI coverage and delivery constraints reject before any purchase", () => {
  expect(sheetCompose.params.safeParse({ image: generation }).success).toBe(false);
  expect(
    sheetCompose.params.safeParse({ image: generation, ui: { targets: [{ ...ui.targets[0], target_slot: "wrong" }] } })
      .success,
  ).toBe(false);
  expect(
    sheetCompose.params.safeParse({
      image: generation,
      ui,
      skin: { item_frames: [{ target_slot: "bus.hood", width: 32, height: 32 }] },
    }).success,
  ).toBe(false);
});
test("cut failure identifies the retained original and failed child without another generation", async () => {
  const calls: string[] = [];
  const tracked = Object.fromEntries(
    Object.entries(stubs).map(([type, make]) => [
      type,
      () => {
        calls.push(type);
        return type.endsWith("_ui") ? { failed: "PIXEL_BUS_SHEET_UNMET", retryable: false } : make();
      },
    ]),
  );
  await expect(run({ image: generation, ui }, tracked)).rejects.toMatchObject({
    code: "PIXEL_BUS_SHEET_UNMET",
    detail: expect.stringMatching(/sheet-1.*ui_image.*无需重新生图/),
  });
  expect(calls.filter((t) => t === "pixel_bus.asset_sheet_generate")).toHaveLength(1);
});
test("generation failure never attempts a cut", async () => {
  let cuts = 0;
  await expect(
    run(
      { image: generation, ui },
      {
        ...stubs,
        "pixel_bus.asset_sheet_generate": () => ({ failed: "PIXEL_BUS_NO_CANDIDATE", retryable: false }),
        "pixel_bus.asset_sheet_slice": () => {
          cuts++;
          return produced(["bad"]);
        },
      },
    ),
  ).rejects.toMatchObject({ code: "JOB_CHILD_FAILED" });
  expect(cuts).toBe(0);
});

test("interrupted cuts allow retry while invalid geometry requires correcting the slice", async () => {
  const interrupted = () => ({ failed: "JOB_CANCELED", retryable: true });
  await expect(
    run({ image: generation, ui }, { ...stubs, "pixel_bus.asset_sheet_slice": interrupted }),
  ).rejects.toMatchObject({ code: "PIXEL_BUS_SHEET_INTERRUPTED", detail: expect.stringContaining("sheet-1") });
  await expect(
    run(
      { image: generation, ui },
      {
        ...stubs,
        "pixel_bus.asset_sheet_slice": interrupted,
        "pixel_bus.asset_sheet_slice_ui": () => ({ failed: "PIXEL_BUS_SHEET_UNMET", retryable: false }),
      },
    ),
  ).rejects.toMatchObject({ code: "PIXEL_BUS_SHEET_UNMET" });
});
