import { expect, test } from "vitest";
import { pixelBusGame } from "../../module.ts";
import { routeInfo, routeRows } from "../../src/server/art/chains/routes.ts";
import { ART_CRAFT_SIZES } from "../../src/server/art/sizes.ts";

test("every registered art method has a unique route and usable reference notes", () => {
  const codes = new Set<string>();
  for (const method of pixelBusGame.production_methods ?? []) {
    if (method.axis?.key !== "artwork_size") continue;
    const key = method.type.slice(method.type.indexOf(".") + 1);
    const info = routeInfo(key);
    expect(method.route).toEqual({
      code: info.code,
      family: info.family,
      ...(key === "art_split_openai" ? {} : { output: { attribute: "chain", value: key } }),
    });
    expect(info.code).toMatch(/^[A-E][1-9]\d*$/);
    expect(info.family.length).toBeGreaterThan(0);
    expect(codes.has(info.code)).toBe(false);
    codes.add(info.code);
    expect(info.refs.length).toBeGreaterThan(0);
    for (const ref of info.refs) {
      expect(new URL(ref.url).protocol).toBe("https:");
      expect(ref.use.trim()).not.toBe("");
      expect(routeRows(key).some((r) => r.value.includes(ref.url))).toBe(true);
    }
  }
  expect(codes.size).toBe(Object.keys(ART_CRAFT_SIZES).length);
  expect(() => routeInfo("other")).toThrow();
});

test("only guided generation grants its source image to a model", () => {
  const artwork = pixelBusGame.products.find((p) => p.id === "artwork");
  for (const [name, role, grant] of [
    ["convert", "original", false],
    ["perfect", "original", false],
    ["pixeloe", "original", false],
    ["reference", "reference", true],
  ] as const) {
    const job = pixelBusGame.jobs.find((j) => j.type === `pixel_bus.art_lab_${name}`);
    if (job?.kind !== "PRODUCTION") throw Error("Missing production declaration");
    expect(job.inputs).toEqual([role]);
    const source = artwork?.sources?.find((s) => s.role === role);
    expect(source?.product).toBe("reference_image");
    expect(source?.reference === true).toBe(grant);
  }
});
