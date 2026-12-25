import { jsonSchemaOf } from "@erp4/sdk";
import { expect, test } from "vitest";
import { pixelBusGame } from "../../module.ts";
import { ART_CRAFT_SIZES, artSizeByKey } from "../../src/server/art/sizes.ts";
import { SIZE_KEYS } from "../../src/shared/sizes.ts";

test("artwork capabilities use the same supported sizes as production parameters", () => {
  for (const [craft, sizes] of Object.entries(ART_CRAFT_SIZES)) {
    const method = pixelBusGame.production_methods?.find((m) => m.type === `pixel_bus.${craft}`);
    expect(method?.axis?.parameter).toBe("size");
    expect(method?.axis?.values.map((v) => v.value).sort()).toEqual([...sizes].sort());
    const ordered = method?.axis?.values.map((v) => artSizeByKey(v.value));
    const areas = ordered?.map((s) => s.width * s.height);
    expect(areas).toEqual(areas?.toSorted((a, b) => a - b));
    const job = pixelBusGame.jobs.find((j) => j.type === method?.type);
    expect(job).toBeDefined();
    if (!job) throw Error("missing artwork Job");
    const schema = jsonSchemaOf(job.params, "input");
    const options = (schema as { properties: { size: { oneOf: { const: string }[] } } }).properties.size.oneOf;
    expect(options.map((o) => o.const).sort(), craft).toEqual([...sizes].sort());
  }
});

test("production supports all receiver sizes and lab trials expose only their target canvas", () => {
  for (const [key, sizes] of Object.entries(ART_CRAFT_SIZES))
    expect([...sizes].sort(), key).toEqual(key.startsWith("art_lab_") ? ["s38x52"] : [...SIZE_KEYS].sort());
});
