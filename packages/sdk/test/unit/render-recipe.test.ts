import { describe, expect, test } from "vitest";
import { decodeRenderRecipe, RENDER_RECIPE_MAX_BYTES } from "../../src/render-recipe.ts";

const recipe = {
  version: 1,
  purpose: "PREVIEW",
  projection: "ORTHOGRAPHIC",
  yaw_deg: -35,
  pitch_deg: 18,
  light: "STUDIO",
  pixel_width: 512,
  pixel_height: 768,
  transparent: true,
};
const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
const validate = (content: Uint8Array) => {
  try {
    decodeRenderRecipe(content);
    return [];
  } catch (error) {
    return [String(error)];
  }
};

describe("render recipe admission", () => {
  test("accepts plain data and measures every recipe field without changing it", () => {
    const bytes = encode(recipe);
    expect(validate(bytes)).toEqual([]);
    expect(decodeRenderRecipe(bytes)).toEqual(recipe);
  });

  test("accepts the supported rendering options and inclusive numeric bounds", () => {
    const alternate = {
      ...recipe,
      purpose: "RENDER",
      projection: "PERSPECTIVE",
      light: "DAYLIGHT",
      yaw_deg: 180,
      pitch_deg: -90,
      pixel_width: 1,
      pixel_height: 4096,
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
    ["nonpositive pixel_width", { pixel_width: 0 }],
    ["oversize pixel_height", { pixel_height: 4097 }],
    ["fractional dimensions", { pixel_width: 10.5 }],
    ["string dimension", { pixel_width: "512" }],
    ["string transparency", { transparent: "true" }],
    ["script field", { script: "import os" }],
    ["file path", { file: "/tmp/model.blend" }],
    ["external URI", { uri: "https://example.com/model.glb" }],
    ["nested data", { camera: { projection: "ORTHOGRAPHIC" } }],
  ])("rejects %s", (_name, patch) => {
    expect(validate(encode({ ...recipe, ...patch }))?.length).toBeGreaterThan(0);
  });

  test.each([null, [], "recipe", 4, {}, { ...recipe, pixel_width: undefined }])(
    "rejects non-objects or incomplete data %#",
    (value) => {
      expect(validate(encode(value))?.length).toBeGreaterThan(0);
    },
  );

  test("rejects malformed JSON, invalid UTF-8 and nonfinite numbers", () => {
    expect(validate(new TextEncoder().encode("{"))?.length).toBeGreaterThan(0);
    expect(validate(new Uint8Array([0x7b, 0xff, 0x7d]))?.length).toBeGreaterThan(0);
    expect(
      validate(new TextEncoder().encode(JSON.stringify(recipe).replace('"pixel_width":512', '"pixel_width":1e999')))
        ?.length,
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
});
