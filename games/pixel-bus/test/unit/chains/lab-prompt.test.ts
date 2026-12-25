import { z } from "@erp4/sdk";
import { expect, test } from "vitest";
import { bead } from "../../../src/server/art/chains/lab/bead.ts";
import { sketch } from "../../../src/server/art/chains/lab/sketch.ts";

test("bead recipe carries supplied recognition features without requiring a creative card", () => {
  const p = z.strictObject(bead.shape).parse({
    subject: "一只绿色树蛙坐在大草莓上挥手",
    features: "凸起的双眼、圆脸、分开的手指",
    background: "浅蓝天空与深蓝叶片",
  });
  const input = { ...p, evidence: "should-not-be-rendered", quality: "low" };
  const prompt = bead.prompt(input);
  expect(prompt).toContain(JSON.stringify(p));
  expect(prompt).not.toContain("should-not-be-rendered");
  expect(prompt).not.toContain("undefined");
  expect(z.strictObject(bead.shape).safeParse({ ...p, creative_card: "unexpected" }).success).toBe(false);
});

test("sketch recipe keeps silhouette, action and color roles as separate picture content", () => {
  const p = z.strictObject(sketch.shape).parse(sketch.example);
  const input = { ...p, name: "should-not-be-rendered", quality: "low" };
  const prompt = sketch.prompt(input);
  expect(JSON.parse(prompt.split("\n").at(-1) ?? "")).toEqual(p);
  expect(prompt).not.toContain("should-not-be-rendered");
  expect(prompt).not.toContain("undefined");
});

test.each([
  { shape: bead.shape, example: bead.example },
  { shape: sketch.shape, example: sketch.example },
])(
  "recipe fields reject missing, blank or unbounded content and expose Chinese form metadata",
  ({ shape, example }) => {
    const schema = z.strictObject(shape);
    expect(schema.safeParse(example).success).toBe(true);
    for (const [key, field] of Object.entries(shape)) {
      const missing: Record<string, unknown> = { ...example };
      delete missing[key];
      expect(schema.safeParse(missing).success).toBe(false);
      expect(schema.safeParse({ ...example, [key]: "  " }).success).toBe(false);
      expect(schema.safeParse({ ...example, [key]: "x".repeat(1000) }).success).toBe(false);
      expect(field.meta()?.title).toMatch(/[\u4e00-\u9fff]/);
    }
  },
);
