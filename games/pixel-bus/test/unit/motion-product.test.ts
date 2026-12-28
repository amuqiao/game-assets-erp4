import { describe, expect, test } from "vitest";
import { pixelBusGame } from "../../module.ts";
import {
  MOTION_SLOT_SPEC,
  measureMotionContent,
  proceduralMotion,
  validateMotionContent,
} from "../../src/server/motion/product.ts";
import {
  defaultMotion,
  MOTION_MAX_BYTES,
  MotionConfigError,
  motionConfig,
  readMotion,
} from "../../src/shared/motion/config.ts";
import { catV1Sha256 } from "../../src/shared/motion/manifest.ts";

const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
const motion = () => ({ ...defaultMotion, params: { ink: "#a0B1c2" } });

describe("motion JSON contract", () => {
  test("reads the exact built-in version and preserves supplied ink", () => {
    const value = motion();
    expect(readMotion(bytes(value))).toEqual(value);
    expect(readMotion(bytes(defaultMotion)).source_sha256).toBe(catV1Sha256);
    expect(readMotion(bytes(value))).not.toBe(value);
  });

  test.each([
    ["format", "pixel-bus.motion@2"],
    ["use", "arrival"],
    ["template", "unknown"],
    ["version", 2],
    ["version", "1"],
    ["source_sha256", "0".repeat(64)],
    ["params", { ink: "#fff" }],
    ["params", { ink: "red" }],
    ["params", { ink: "#12345g" }],
    ["params", { ink: "#123456\n" }],
    ["params", { ink: 123456 }],
    ["params", { ink: "#ffffff", script: "alert(1)" }],
    ["params", {}],
    ["params", null],
    ["params", []],
  ])("refuses an invalid %s value %j", (key, value) => {
    const input = bytes({ ...motion(), [key]: value });
    expect(() => readMotion(input)).toThrow(MotionConfigError);
    expect(validateMotionContent(input)).toHaveLength(1);
  });

  test("refuses each missing field, extra fields and non-objects", () => {
    for (const key of Object.keys(motion())) {
      const partial = Object.fromEntries(Object.entries(motion()).filter(([name]) => name !== key));
      expect(() => readMotion(bytes(partial))).toThrow(/requires exactly/);
    }
    for (const value of [null, [], "script", { ...motion(), url: "https://example.com/motion.js" }]) {
      expect(validateMotionContent(bytes(value))).toHaveLength(1);
    }
  });

  test("rejects malformed JSON, invalid UTF-8 and bytes over the bounded input size", () => {
    expect(() => readMotion(new TextEncoder().encode("{"))).toThrow("valid JSON");
    expect(() => readMotion(new Uint8Array([0xc0, 0xaf]))).toThrow("UTF-8");
    expect(() => readMotion(new Uint8Array(MOTION_MAX_BYTES + 1))).toThrow("exceeds");
    const serialized = new TextEncoder().encode(JSON.stringify(motion()));
    const boundary = new Uint8Array(MOTION_MAX_BYTES).fill(0x20);
    boundary.set(serialized);
    expect(readMotion(boundary)).toEqual(motion());
    expect(validateMotionContent(new Uint8Array([0xff]))).toHaveLength(1);
  });

  test("does not accept executable objects as parameters", () => {
    for (const ink of ["javascript:alert(1)", "url(https://example.com/color)", { expression: "time()" }]) {
      expect(validateMotionContent(bytes({ ...motion(), params: { ink } }))).toHaveLength(1);
    }
  });
});

describe("procedural_motion product", () => {
  test("slot conditions pin the measured template identity and source digest", () => {
    const spec = { use: "departure", template: "cat_pixel", version: 1, source_sha256: catV1Sha256 };
    expect(proceduralMotion.slot_spec).toBe(MOTION_SLOT_SPEC);
    expect(MOTION_SLOT_SPEC.conditions(MOTION_SLOT_SPEC.schema.parse(spec))).toEqual([
      { attribute: "production_usage", op: "EQ", value: "production" },
      { attribute: "use", op: "EQ", value: "departure" },
      { attribute: "template", op: "EQ", value: "cat_pixel" },
      { attribute: "version", op: "EQ", value: 1 },
      { attribute: "source_sha256", op: "EQ", value: catV1Sha256 },
    ]);
    const changed = MOTION_SLOT_SPEC.schema.parse({ ...spec, source_sha256: "a".repeat(64) });
    expect(MOTION_SLOT_SPEC.conditions(changed)).toContainEqual({
      attribute: "source_sha256",
      op: "EQ",
      value: "a".repeat(64),
    });
    for (const bad of [
      { ...spec, use: "arrival" },
      { ...spec, template: "unknown" },
      { ...spec, version: 2 },
      { ...spec, source_sha256: "bad" },
      { ...spec, extra: true },
      { use: "departure", template: "cat_pixel", version: 1 },
    ]) {
      expect(MOTION_SLOT_SPEC.schema.safeParse(bad).success).toBe(false);
    }
  });

  test("uses the existing import, title and optional same-product source contracts", () => {
    expect(pixelBusGame.products.filter((product) => product.id === "procedural_motion")).toEqual([proceduralMotion]);
    expect(proceduralMotion).toMatchObject({
      title: "程序动效",
      importable: true,
      title_attribute: "title",
      media: { content: ["application/json"], max_bytes: MOTION_MAX_BYTES },
      sources: [{ role: "derived_from_motion", product: "procedural_motion", required: false, production_only: true }],
    });
    expect(proceduralMotion.attributes.find((attribute) => attribute.name === "title")).toMatchObject({
      source: "GIVEN",
      required: true,
    });
  });

  test("derives every searchable attribute from accepted content", () => {
    const input = bytes(motion());
    expect(validateMotionContent(input)).toEqual([]);
    const attributes = measureMotionContent(input);
    expect(attributes).toEqual({
      use: "departure",
      template: "cat_pixel",
      version: 1,
      source_sha256: catV1Sha256,
      ink: motion().params.ink,
    });
    for (const name of Object.keys(attributes)) {
      expect(proceduralMotion.attributes.find((attribute) => attribute.name === name)).toMatchObject({
        source: "MEASURED",
        required: true,
      });
    }
    expect(Object.keys(attributes)).not.toContain("title");
    expect(() => measureMotionContent(bytes({ ...motion(), version: 2 }))).toThrow(MotionConfigError);
  });
});

test("each departure template requires its own source and retains its identity on import", () => {
  const names = proceduralMotion.attributes.find((a) => a.name === "template");
  expect(names).toMatchObject({
    enum_values: expect.arrayContaining(
      ["line_bus", "puppy_bus", "heart_bus"].map((value) => expect.objectContaining({ value })),
    ),
  });
  for (const name of ["line_bus", "puppy_bus", "heart_bus"]) {
    expect(() => readMotion(bytes({ ...defaultMotion, template: name }))).toThrow(MotionConfigError);
  }
});

test("custom playback parameters survive serialization without making v1 slots interchangeable", () => {
  const params = { stroke: 120, speed: 150, amplitude: 80 };
  const next = motionConfig("cat_pixel", "#ffd36a", params);
  expect(next.version).toBe(2);
  expect(readMotion(bytes(next))).toEqual(next);
  expect(() => readMotion(bytes({ ...next, source_sha256: catV1Sha256 }))).toThrow(MotionConfigError);
  expect(() => readMotion(bytes({ ...next, version: 1 }))).toThrow(MotionConfigError);
  expect(() => readMotion(bytes({ ...defaultMotion, params: next.params }))).toThrow(MotionConfigError);
  expect(motionConfig("cat_pixel", "#ffffff", { stroke: 100, speed: 100, amplitude: 100 })).toEqual(defaultMotion);
  for (const change of [
    { speed: 0 },
    { speed: 52 },
    { amplitude: 150 },
    { stroke: 200 },
    { stroke: "100" },
    { script: "noop" },
    { speed: undefined },
  ]) {
    expect(() => readMotion(bytes({ ...next, params: { ...next.params, ...change } }))).toThrow(MotionConfigError);
  }
});
