import { expect, test } from "vitest";
import { pixelBusGame } from "../../module.ts";
import { routeInfo, routeRows } from "../../src/server/art/chains/routes.ts";
import { ART_CRAFT_SIZES } from "../../src/shared/artwork/sizes.ts";

test("every registered art method has a unique route and usable reference notes", () => {
  const codes = new Set<string>();
  for (const method of pixelBusGame.production_methods ?? []) {
    if (method.axis?.key !== "artwork_size") continue;
    const key = method.type.slice(method.type.indexOf(".") + 1);
    const info = routeInfo(key);
    expect(method.route).toEqual({
      code: info.code,
      family: info.family,
      output: { attribute: "chain", value: key },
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

test("the import leads production and every procedural picture stays a calibration entry", () => {
  const purposes = Object.fromEntries(
    (pixelBusGame.production_methods ?? [])
      .filter((m) => m.axis?.key === "artwork_size")
      .map((m) => [m.type.replace("pixel_bus.", ""), m.purpose]),
  );
  expect(purposes).toEqual({
    art_import: "PREFERRED",
    art_process: "STANDARD",
    art_procedural: "CALIBRATION",
    art_chibi: "CALIBRATION",
    art_icon: "CALIBRATION",
  });
});
