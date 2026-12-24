import { jsonSchemaOf } from "@erp4/sdk";
import { expect, test } from "vitest";
import { pixelBusGame } from "../../module.ts";
import { ART_CRAFT_SIZES, artSizeByKey } from "../../src/server/art/sizes.ts";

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
    expect(JSON.stringify(schema)).toContain('"size"');
    expect(job.flow?.length).toBeGreaterThan(0);
  }
});

test("split artwork keeps both layer branches before composing, with conditional backgrounds grouped", () => {
  const job = pixelBusGame.jobs.find((j) => j.type === "pixel_bus.art_split_openai");
  expect(job?.flow?.find((n) => n.key === "sprite")?.after).toEqual(["story"]);
  expect(job?.flow?.find((n) => n.key === "backdrop")?.after).toEqual(["story"]);
  expect(job?.flow?.find((n) => n.key === "backdrop")?.child_types).toEqual([
    "pixel_bus.backdrop_openai",
    "pixel_bus.backdrop_procedural",
  ]);
  expect(job?.flow?.find((n) => n.key === "compose")?.after).toEqual(["sprite", "backdrop"]);
});

test("AI original replay remains conditional and whole artwork retains readability assessment", () => {
  const whole = pixelBusGame.jobs.find((j) => j.type === "pixel_bus.art_pixel_openai");
  expect(whole?.flow?.find((n) => n.key === "image")?.note).toContain("复用");
  expect(whole?.flow?.find((n) => n.key === "review")?.child_types).toContain("images.match");
  const sprite = pixelBusGame.jobs.find((j) => j.type === "pixel_bus.sprite_openai");
  expect(sprite?.flow?.some((n) => n.key === "review")).toBe(false);
});
