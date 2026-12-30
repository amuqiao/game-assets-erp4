import { expect, test } from "vitest";
import { defineAssetContract } from "../../src/asset-contract.ts";
import { selectionProblems } from "../../src/asset-pack/validate.ts";
import { AudioDeliverySpec, audioSlotConditions } from "../../src/audio-contract.ts";
import { checkAudioDesign } from "../../src/audio-design.ts";

const key = "forest.rain";
const spec = { target_slot: key, channels: 2, type: "SFX", loop: true, mix_lufs: -22, max_duration_ms: 4000 } as const;
const choice = { product_id: "audio", position: key, outputs: { main: key }, optional: true };
const definition = {
  game_id: "forest",
  id: "ambience",
  version: 1,
  slots: [{ name: key, product_id: "audio", spec }],
  selections: [choice],
};
const design = {
  schema_version: 1 as const,
  game_id: "forest",
  contract_id: "ambience",
  revision: 1,
  intent: "宁静",
  cues: [
    {
      key,
      name: "小雨",
      group: "环境",
      trigger: "进森林",
      purpose: "天气",
      requirements: ["轻"],
      avoid: ["雷声"],
      acceptance: ["循环无接缝"],
    },
  ],
};
test("a game binds its own keys and loop policy with complete delivery constraints", () => {
  checkAudioDesign("forest", design, [defineAssetContract(definition)]);
  expect(AudioDeliverySpec.safeParse({ ...spec, channels: undefined }).success).toBe(false);
  expect(() =>
    checkAudioDesign("forest", design, [
      defineAssetContract({
        ...definition,
        slots: [{ name: key, product_id: "audio", spec: { ...spec, target_slot: "forest.wind" } }],
      }),
    ]),
  ).toThrow(/binding/);
  const conditions = audioSlotConditions(spec, { target: -18, tolerance: 1, peak: -2 });
  expect(conditions).toContainEqual({ attribute: "loudness_lufs", op: "RANGE", value: { min: -23, max: -21 } });
  expect(conditions).toContainEqual({ attribute: "loopable", op: "EQ", value: true });
});
test("optional leaves cannot be shared or grouped", () => {
  for (const selections of [
    [choice, { ...choice, position: "other" }],
    [{ ...choice, outputs: { main: key, extra: key } }],
  ]) {
    expect(() => defineAssetContract({ ...definition, selections })).toThrow(/Invalid asset contract/);
  }
});
test("silence can occur more than once but every position must be distinct", () => {
  const asset_contract = { id: "ambience", version: 1, digest: "a".repeat(64) };
  const check = (keys: string[]) =>
    selectionProblems(
      {
        asset_contract,
        selections: keys.map((position) => ({ position, product_id: "audio", item_id: null, outputs: [] })),
      },
      [],
    );
  expect(check(["rain", "wind"])).toEqual([]);
  expect(check(["rain", "rain"])).toMatchObject([{ code: "SELECTION_DUPLICATE" }]);
});
