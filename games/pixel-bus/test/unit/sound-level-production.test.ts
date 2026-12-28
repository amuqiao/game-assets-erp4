import { z } from "@erp4/sdk";
import { expect, test } from "vitest";
import { activation, audioBatch, audioDesign } from "../../src/server/audio/batch.ts";
import { AudioGenerateParams } from "../../src/server/audio/index.ts";
import { deliveryContract } from "../../src/server/export/contract.ts";

const batch = () => ({
  activation,
  direction_id: "soft-toy",
  style: "起音清楚，柔和的玩具声音",
  rounds: 1,
  entries: [{ key: "sfx.car.start", preset: "car_roll", brief: "车辆向前移动" }],
});

test("the public schema supplies the current activation while omission and stale snapshots still fail", () => {
  const schema = z.toJSONSchema(audioBatch.params, { io: "input" });
  expect(schema.required).toContain("activation");
  expect(schema.properties?.activation).toMatchObject({
    default: activation,
    "x-parameter-role": "CONTRACT_ACTIVATION",
  });
  expect(audioBatch.params.parse(batch())).toEqual({ ...batch(), production_usage: "production" });
  const { activation: _activation, ...missing } = batch();
  expect(audioBatch.params.safeParse(missing).success).toBe(false);
  expect(audioBatch.params.safeParse({ ...batch(), activation: "stale" }).success).toBe(false);
});

test("grouped audio offers only contracted short sounds with readable purpose names", () => {
  const schema = z.toJSONSchema(audioBatch.params, { io: "input" });
  const entries = schema.properties?.entries;
  if (typeof entries !== "object" || typeof entries.items !== "object" || Array.isArray(entries.items))
    throw Error("Missing grouped audio schema");
  const key = entries.items.properties?.key;
  if (typeof key !== "object") throw Error("Missing grouped audio purpose");
  const keys = new Set(
    deliveryContract.definition.slots
      .filter((s) => s.product_id === "audio" && s.spec.type === "SFX")
      .map((s) => s.name),
  );
  expect(key.oneOf).toEqual(
    audioDesign.cues
      .filter((cue) => keys.has(cue.key))
      .map((cue) => ({ type: "string", const: cue.key, title: cue.name })),
  );
  expect(
    audioBatch.params.safeParse({ ...batch(), entries: [{ ...batch().entries[0], key: "music.bgm" }] }).success,
  ).toBe(false);
});

test("model selection and requested duration remain visible cost decisions", () => {
  const schema = z.toJSONSchema(AudioGenerateParams, { io: "input" });
  for (const key of ["model", "duration_ms", "prompt", "type"]) {
    const field = schema.properties?.[key];
    expect(field).toBeTypeOf("object");
    expect(field).not.toHaveProperty("x-parameter-role", "TUNING");
  }
});
