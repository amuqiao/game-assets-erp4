import { invokeTool } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import { artworkPng } from "../../src/server/art/artwork-file.ts";
import { admitLevel } from "../../src/server/make/admit.ts";
import { DIFFICULTY_RULERS } from "../../src/server/registries.ts";
import { levelPreflightTool } from "../../src/server/tools/level-preflight.ts";
import { resolveSpec, SIZE_PRESETS, specPreset, validateSizePresets } from "../../src/shared/index.ts";

const rows = Array.from({ length: 18 }, (_, y) => (y < 9 ? "a".repeat(17) : "n".repeat(17)));
const png = artworkPng({ width: 17, height: 18, rows });
const spec = (cap: number, steps: readonly [number, number]) => ({
  ...specPreset("starter"),
  structure: { ...specPreset("starter").structure, seat_cap: cap, steps },
});

describe("production preflight", () => {
  test("small artwork preserves the requested difficulty and mechanism", () => {
    const preset = specPreset("hard");
    expect(resolveSpec(preset, "s17x18", DIFFICULTY_RULERS.get("l2")).difficulty.tier).toBe("hard");
    const result = admitLevel(png, preset, 1n, "light");
    expect(result).toMatchObject({ ok: true, admission: { resolved: { mechanisms: { density: expect.any(Array) } } } });
  });

  test("rejects impossible steps before search and accepts the revised cap", () => {
    expect(admitLevel(png, spec(15, [8, 12]), 1n)).toMatchObject({ ok: false, code: "PIXEL_BUS_CONSTRAINT_UNMET" });
    const accepted = admitLevel(png, spec(40, [8, 12]), 1n);
    expect(accepted).toMatchObject({ ok: true });
    if (!accepted.ok) throw Error("admission failed");
    expect(accepted.admission.fleet).toHaveLength(8);
    const preview = invokeTool(levelPreflightTool, {
      png_base64: Buffer.from(png).toString("base64"),
      spec: spec(40, [8, 12]),
      seed: 1,
      mechanisms: "none",
    });
    expect(preview).toMatchObject({
      kind: "OK",
      output: { ok: true, spec_digest: accepted.admission.specDigest, cars: 8, steps: [8, 8] },
    });
  });

  test("does not erase an explicit overlay through a size exception", () => {
    const input = { ...specPreset("hard"), by_size: { s17x18: { structure: { mechanisms: null } } } };
    expect(admitLevel(png, input, 1n, "light")).toMatchObject({ ok: false, code: "PIXEL_BUS_SPEC_INVALID" });
  });

  test("invalid steps and invalid size registrations are rejected explicitly", () => {
    expect(admitLevel(png, spec(40, [12, 8]), 1n)).toMatchObject({ ok: false, code: "PIXEL_BUS_SPEC_INVALID" });
    expect(() => validateSizePresets([SIZE_PRESETS[0], SIZE_PRESETS[0]])).toThrow("duplicate");
    expect(() => validateSizePresets([{ ...SIZE_PRESETS[0], width: 39 }])).toThrow("exceeds");
    expect(() => validateSizePresets([{ ...SIZE_PRESETS[0], colors: { min: 3, max: 2 } }])).toThrow("invalid color");
  });

  test("unregistered grids are refused rather than resized", () => {
    const bad = artworkPng({ width: 16, height: 18, rows: rows.map((r) => r.slice(0, 16)) });
    expect(admitLevel(bad, specPreset("starter"), 1n)).toMatchObject({
      ok: false,
      code: "PIXEL_BUS_ARTWORK_NOT_ADMITTED",
    });
  });
});

test("preflight and level production reject source colors that would silently merge", () => {
  const image = artworkPng({
    width: 17,
    height: 18,
    rows: Array.from({ length: 18 }, (_, i) => (i % 2 ? "e" : "f").repeat(17)),
  });
  expect(admitLevel(image, specPreset("starter"), 1n, "none")).toMatchObject({
    ok: false,
    detail: expect.stringContaining("同图色差"),
  });
});
