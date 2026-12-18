import { describe, expect, test } from "vitest";
import { decodeRenderRecipe, RENDER_RECIPE_MAX_BYTES, renderRecipe } from "../../src/render-recipe.ts";

const recipe = {
  version: 1,
  purpose: "preview",
  projection: "orthographic",
  yaw_deg: -35,
  pitch_deg: 18,
  light: "studio",
  width: 512,
  height: 768,
  transparent: true,
};
const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
const validate = (content: Uint8Array) => renderRecipe.validate_content?.(content, { name: "车头向左" });

describe("render recipe admission", () => {
  test("accepts plain data and measures every recipe field without changing it", () => {
    const bytes = encode(recipe);
    expect(validate(bytes)).toEqual([]);
    expect(decodeRenderRecipe(bytes)).toEqual(recipe);
    expect(renderRecipe.measure_content?.(bytes)).toEqual(recipe);
    expect(renderRecipe.importable).toBe(true);
    expect(renderRecipe.delivery).toBeUndefined();
    expect(renderRecipe.media.content).toEqual(["application/json"]);
    expect(
      renderRecipe.attributes
        .filter((attribute) => attribute.source === "MEASURED")
        .map((a) => a.name)
        .sort(),
    ).toEqual(Object.keys(recipe).sort());
  });

  test("accepts the supported rendering options and inclusive numeric bounds", () => {
    const alternate = {
      ...recipe,
      purpose: "render",
      projection: "perspective",
      light: "daylight",
      yaw_deg: 180,
      pitch_deg: -90,
      width: 1,
      height: 4096,
      transparent: false,
    };
    expect(validate(encode(alternate))).toEqual([]);
    expect(validate(encode({ ...alternate, yaw_deg: -180, pitch_deg: 90 }))).toEqual([]);
  });

  test.each([
    ["unknown version", { version: 2 }],
    ["unknown purpose", { purpose: "bake" }],
    ["unknown projection", { projection: "panoramic" }],
    ["unknown light", { light: "python:setup" }],
    ["yaw below range", { yaw_deg: -181 }],
    ["yaw above range", { yaw_deg: 181 }],
    ["pitch below range", { pitch_deg: -91 }],
    ["pitch above range", { pitch_deg: 91 }],
    ["nonpositive width", { width: 0 }],
    ["oversize height", { height: 4097 }],
    ["fractional dimensions", { width: 10.5 }],
    ["string dimension", { width: "512" }],
    ["string transparency", { transparent: "true" }],
    ["script field", { script: "import os" }],
    ["file path", { file: "/tmp/model.blend" }],
    ["external URI", { uri: "https://example.com/model.glb" }],
    ["nested data", { camera: { projection: "orthographic" } }],
  ])("rejects %s", (_name, patch) => {
    expect(validate(encode({ ...recipe, ...patch }))?.length).toBeGreaterThan(0);
  });

  test.each([null, [], "recipe", 4, {}, { ...recipe, width: undefined }])(
    "rejects non-objects or incomplete data %#",
    (value) => {
      expect(validate(encode(value))?.length).toBeGreaterThan(0);
    },
  );

  test("rejects malformed JSON, invalid UTF-8 and nonfinite numbers", () => {
    expect(validate(new TextEncoder().encode("{"))?.length).toBeGreaterThan(0);
    expect(validate(new Uint8Array([0x7b, 0xff, 0x7d]))?.length).toBeGreaterThan(0);
    expect(
      validate(new TextEncoder().encode(JSON.stringify(recipe).replace('"width":512', '"width":1e999')))?.length,
    ).toBeGreaterThan(0);
  });

  test("enforces the byte limit before decoding and preserves exact-limit valid input", () => {
    const bytes = encode(recipe);
    const padded = new Uint8Array(RENDER_RECIPE_MAX_BYTES).fill(0x20);
    padded.set(bytes);
    expect(validate(padded)).toEqual([]);
    expect(validate(new Uint8Array(RENDER_RECIPE_MAX_BYTES + 1))?.length).toBeGreaterThan(0);
    expect(() => decodeRenderRecipe(new Uint8Array(RENDER_RECIPE_MAX_BYTES + 1))).toThrow();
  });

  test("refuses a blank given name and throws if invalid bytes reach measurement", () => {
    expect(renderRecipe.validate_content?.(encode(recipe), { name: "  " })?.length).toBeGreaterThan(0);
    expect(() => renderRecipe.measure_content?.(encode({ ...recipe, width: -1 }))).toThrow();
  });
});
