import { jsonSchemaOf } from "@erp4/sdk";
import { runJob } from "@erp4/sdk/testing";
import { expect, test } from "vitest";
import { pixelBusGame } from "../../module.ts";
import { motionGenerate } from "../../src/server/motion/job.ts";
import { MotionParams } from "../../src/server/motion/params.ts";
import { motionConfig, readMotion } from "../../src/shared/motion/config.ts";
import { motionTemplates } from "../../src/shared/motion/manifest.ts";

const request = { title: "暖黄小猫", template: "cat_pixel", ink: "#FFD36A", stroke: 110, speed: 90, amplitude: 120 };

test("one free production materializes a complete, reproducible motion original", async () => {
  const first = await runJob(pixelBusGame, motionGenerate.type, request);
  const second = await runJob(pixelBusGame, motionGenerate.type, request);
  expect(first.output?.items).toHaveLength(1);
  expect(second.output).toEqual(first.output);
  const item = first.output?.items[0];
  if (!item) throw new Error("Missing motion output");
  expect(item.attributes).toEqual({ title: request.title, production_usage: "production" });
  expect(item.content.media_type).toBe("application/json");
  expect(readMotion(item.content.bytes)).toEqual(
    motionConfig("cat_pixel", request.ink, {
      stroke: request.stroke,
      speed: request.speed,
      amplitude: request.amplitude,
    }),
  );
  expect(first.submitted).toEqual([]);
  expect(motionGenerate.paid).toBe(false);
});

test("each built-in template is admissible and keeps its exact identity", async () => {
  for (const template of Object.keys(motionTemplates)) {
    const run = await runJob(pixelBusGame, motionGenerate.type, { title: template, template });
    const item = run.output?.items[0];
    if (!item) throw new Error("Missing motion output");
    expect(readMotion(item.content.bytes).template).toBe(template);
  }
});

test("invalid tuning and arbitrary executable inputs are refused during admission", async () => {
  for (const change of [
    { template: "unknown" },
    { title: " " },
    { ink: "#ffffff\n" },
    { ink: "url(remote)" },
    { stroke: 71 },
    { speed: 0 },
    { speed: 201 },
    { amplitude: 150 },
    { amplitude: Number.NaN },
    { script: "file.ts" },
  ])
    await expect(runJob(pixelBusGame, motionGenerate.type, { ...request, ...change })).rejects.toThrow();
});

test("production schema declares a safe draft projection and independent percentage controls", () => {
  const schema = jsonSchemaOf(MotionParams);
  const properties = schema.properties as Record<string, Record<string, unknown>>;
  expect(properties.template?.["x-draft-preview"]).toEqual({
    player: "motion_view",
    delivery: expect.any(Object),
    fields: ["template", "ink", "stroke", "speed", "amplitude"],
  });
  for (const key of ["stroke", "speed", "amplitude"]) {
    expect(properties[key]).toMatchObject({ type: "integer", multipleOf: 5, "x-parameter-role": "PERCENT" });
  }
  expect(properties.derived_from_motion?.["x-ref"]).toMatchObject({ kind: "ITEM", product: "procedural_motion" });
  const once = MotionParams.parse(request);
  expect(MotionParams.parse(once)).toEqual(once);
});
