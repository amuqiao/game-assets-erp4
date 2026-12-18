import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { jsonSchemaOf } from "@erp4/sdk";
import { createFakeContext } from "@erp4/sdk/testing";
import { expect, test, vi } from "vitest";
import { beadBus2Game } from "../../module.ts";
import { OrchardCoachParams, orchardCoach, orchardCoachJob } from "../../src/server/model-builder.ts";
import { ORCHARD_SOURCE_SHA256 } from "../../src/server/orchard-release.ts";

const params = { name: "橘园小巴", paint: "CORAL", luggage: true } as const;

test("the versioned leaf is discoverable with strictly required deterministic parameters", () => {
  expect(beadBus2Game.jobs).toContain(orchardCoachJob);
  expect(orchardCoachJob).toMatchObject({
    type: "bead_bus2.orchard_coach_v1",
    kind: "PRODUCTION",
    execution: "LEAF",
    product: "model_asset",
    max_items: 1,
    model_builder: { id: "orchard_coach", version: 1, source_sha256: ORCHARD_SOURCE_SHA256 },
  });
  expect(jsonSchemaOf(OrchardCoachParams, "input").required).toEqual(["name", "paint", "luggage"]);
  expect(OrchardCoachParams.parse({ ...params, name: " 小巴 " }).name).toBe("小巴");
  for (const invalid of [
    { ...params, name: "  " },
    { ...params, name: "a".repeat(121) },
    { ...params, paint: "RED" },
    { ...params, luggage: undefined },
    { ...params, seed: 1 },
    { ...params, script: "bad.py" },
  ])
    expect(OrchardCoachParams.safeParse(invalid).success).toBe(false);
  expect(
    OrchardCoachParams.safeParse({ ...params, name: "a".repeat(120), paint: "TEAL", luggage: false }).success,
  ).toBe(true);
});

test("one exact GLB is emitted with traceable origin and without fabricated measurements", async () => {
  const bytes = new Uint8Array([1, 2, 3]);
  const buildModel = vi.fn(async () => bytes);
  const output = await orchardCoach(createFakeContext({ params, buildModel }), params);
  expect(buildModel).toHaveBeenCalledExactlyOnceWith();
  expect(output.items).toEqual([
    {
      attributes: {
        name: params.name,
        origin: `bead-bus2/orchard_coach@1 sha256:${ORCHARD_SOURCE_SHA256}`,
        license: "Pixel Bus 项目自制，仅供项目使用。",
      },
      content: { bytes, media_type: "model/gltf-binary" },
    },
  ]);
});

test("missing capability and execution errors fail without any model output", async () => {
  await expect(orchardCoach(createFakeContext({ params }), params)).rejects.toThrow(/buildModel/);
  const error = new Error("build rejected");
  await expect(
    orchardCoach(
      createFakeContext({
        params,
        buildModel: async () => {
          throw error;
        },
      }),
      params,
    ),
  ).rejects.toBe(error);
});

test("the deployed source digest covers the full orchard package, including the artwork", () => {
  const dir = new URL("../../builders/orchard-v1/", import.meta.url);
  const spec = JSON.parse(readFileSync(new URL("builder.json", dir), "utf8"));
  if (orchardCoachJob.kind !== "PRODUCTION" || !orchardCoachJob.model_builder) throw new Error("Missing builder");
  const builder = orchardCoachJob.model_builder;
  expect(spec).toMatchObject({ game_id: beadBus2Game.id, builder_id: builder.id, version: builder.version });
  const names = ["builder.json", ...spec.files].sort();
  const actual = readdirSync(dir, { withFileTypes: true });
  expect(actual.every((file) => file.isFile())).toBe(true);
  expect(actual.map((file) => file.name).sort()).toEqual(names);
  const entries = names.map((name) => {
    const bytes = readFileSync(new URL(name, dir));
    return [name, bytes.length, createHash("sha256").update(bytes).digest("hex")];
  });
  expect(createHash("sha256").update(JSON.stringify(entries)).digest("hex")).toBe(ORCHARD_SOURCE_SHA256);
});
