// The static price table, the fake provider (deterministic flat-icon PNG of the requested size, its three band colors
// from the prompt, scripted failures, encoded with @erp4/sdk/png) and the PNG check every received image passes before it becomes evidence
// (`decodePng`).
import { createHash } from "node:crypto";
import { decodePng } from "@erp4/sdk/png";
import { describe, expect, test } from "vitest";
import { isFree, OPENAI_PRICES, PENDING_COST, tokenCost } from "../../domain/pricing.ts";
import {
  createFakeProvider,
  fakeColors,
  fakeImage,
  MULTI_COLORS,
  multiPlan,
  solidPng,
} from "../../infrastructure/fake-provider.ts";
import { pngSize } from "../../infrastructure/png.ts";

const request = {
  model: "fake-flat",
  prompt: "一只蓝色的猫",
  size: "1536x1024",
  quality: "low",
  background: "auto",
  references: [],
} as const;
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

describe("pricing", () => {
  test("USD micros per token from the usage, text and image input apart", () => {
    const price = OPENAI_PRICES["gpt-image-2.5-flare"];
    if (price === undefined) throw new Error("no price");
    expect(tokenCost({ input_text_tokens: 50, input_image_tokens: 0, output_tokens: 1_000 }, price)).toEqual({
      status: "CONFIRMED",
      micros: { USD: 50 * 5 + 1_000 * 30 },
    });
    expect(tokenCost({ input_text_tokens: 10, input_image_tokens: 100, output_tokens: 0 }, price).micros).toEqual({
      USD: 10 * 5 + 100 * 8,
    });
  });

  test("no usage → PENDING; the fake's free cost is never charged", () => {
    const price = OPENAI_PRICES["gpt-image-2.5-sunburst"];
    if (price === undefined) throw new Error("no price");
    expect(tokenCost(null, price)).toEqual(PENDING_COST);
    expect(isFree(PENDING_COST)).toBe(false);
    expect(isFree({ status: "CONFIRMED", micros: {} })).toBe(true);
  });
});

describe("the fake provider", () => {
  test("the same prompt and size give the same bytes; another prompt another color", async () => {
    const fake = createFakeProvider();
    const first = await fake.generate(request);
    const again = await fake.generate(request);
    if (first.kind !== "RECEIVED" || again.kind !== "RECEIVED" || first.image === null || again.image === null)
      throw new Error("expected images");
    expect(sha(first.image)).toBe(sha(again.image));
    expect(pngSize(first.image)).toEqual({ width: 1536, height: 1024 });
    expect(first.cost).toEqual({ status: "CONFIRMED", micros: {} });
    expect(fakeColors("一只蓝色的猫")).not.toEqual(fakeColors("一只红色的猫"));
    expect(sha(fakeImage({ ...request, prompt: "一只红色的猫" }))).not.toBe(sha(first.image));
  });

  test("the picture is a flat icon: white margin, three bands of distinct saturated colors in the middle", () => {
    const image = decodePng(fakeImage({ model: "fake-flat", prompt: "a cat", size: "1024x1024" }));
    const at = (x: number, y: number) => [...image.data.subarray((y * 1024 + x) * 4, (y * 1024 + x) * 4 + 4)];
    expect(at(0, 0)).toEqual([255, 255, 255, 255]);
    expect(at(1023, 1023)).toEqual([255, 255, 255, 255]);
    expect(at(512, 50)).toEqual([255, 255, 255, 255]);
    const bands = [200, 512, 800].map((y) => at(512, y));
    expect(bands.map((rgba) => rgba.slice(0, 3))).toEqual(fakeColors("a cat").map((rgb) => [...rgb]));
    expect(new Set(bands.map((rgba) => rgba.join(","))).size).toBe(3);
    // Saturated and below any "white background" threshold: every band has a channel well under 235.
    for (const [r, g, b] of bands)
      expect(Math.max(r ?? 0, g ?? 0, b ?? 0) - Math.min(r ?? 0, g ?? 0, b ?? 0)).toBeGreaterThan(100);
    for (const [r, g, b] of bands) expect(Math.max(r ?? 0, g ?? 0, b ?? 0)).toBeLessThan(235);
  });

  test("background transparent: the same picture with the background pixels fully transparent, the subject opaque", () => {
    const prompt = "A fox, at most 4 distinct colors.";
    for (const model of ["fake-flat", "fake-multi"] as const) {
      const opaque = decodePng(fakeImage({ model, prompt, size: "1024x1024" }));
      const clear = decodePng(fakeImage({ model, prompt, size: "1024x1024", background: "transparent" }));
      const alpha = (image: typeof opaque, x: number, y: number) => image.data[(y * 1024 + x) * 4 + 3];
      expect([alpha(opaque, 0, 0), alpha(clear, 0, 0)]).toEqual([255, 0]);
      expect(alpha(clear, 512, 512)).toBe(255);
      expect([...clear.data.subarray((512 * 1024 + 512) * 4, (512 * 1024 + 512) * 4 + 3)]).toEqual([
        ...opaque.data.subarray((512 * 1024 + 512) * 4, (512 * 1024 + 512) * 4 + 3),
      ]);
      expect(fakeImage({ model, prompt, size: "1024x1024", background: "opaque" })).toEqual(
        fakeImage({ model, prompt, size: "1024x1024" }),
      );
    }
  });

  test("fake-multi: a solid background and a centered subject of N equal color sectors, N read from the prompt", () => {
    const prompt = "A fox. Plain solid background, at most 6 distinct colors, no text.";
    const plan = multiPlan(prompt);
    expect(plan.colors).toHaveLength(6);
    const bytes = fakeImage({ model: "fake-multi", prompt, size: "1024x1024" });
    expect(sha(fakeImage({ model: "fake-multi", prompt, size: "1024x1024" }))).toBe(sha(bytes));
    const image = decodePng(bytes);
    const counts = new Map<string, number>();
    let [minX, minY, maxX, maxY] = [1024, 1024, -1, -1];
    for (let y = 0; y < 1024; y++)
      for (let x = 0; x < 1024; x++) {
        const at = (y * 1024 + x) * 4;
        const key = [...image.data.subarray(at, at + 3)].join(",");
        counts.set(key, (counts.get(key) ?? 0) + 1);
        if (key !== "255,255,255")
          [minX, minY, maxX, maxY] = [Math.min(minX, x), Math.min(minY, y), Math.max(maxX, x), Math.max(maxY, y)];
      }
    // Background plus exactly the plan's six colors, every one present with about the same area.
    expect([...counts.keys()].sort()).toEqual(["255,255,255", ...plan.colors.map((c) => c.join(","))].sort());
    const subject = 1024 * 1024 - (counts.get("255,255,255") ?? 0);
    expect(Math.abs(subject / (1024 * 1024) - plan.coverage)).toBeLessThan(0.005);
    for (const color of plan.colors) expect((counts.get(color.join(",")) ?? 0) / subject).toBeCloseTo(1 / 6, 2);
    // Centered: the subject's bounding box sits in the middle.
    expect(Math.abs(minX + maxX - 1023)).toBeLessThanOrEqual(2);
    expect(Math.abs(minY + maxY - 1023)).toBeLessThanOrEqual(2);
    // Every corner is background.
    for (const at of [0, 1023, 1024 * 1023, 1024 * 1024 - 1])
      expect([...image.data.subarray(at * 4, at * 4 + 3)]).toEqual([255, 255, 255]);
  });

  test("fake-multi: the color count is clamped, falls back to the hash, and colors stay apart", () => {
    expect(multiPlan("only 40 colours please").colors).toHaveLength(MULTI_COLORS.max);
    expect(multiPlan("0 colors").colors).toHaveLength(MULTI_COLORS.min);
    const unspecified = ["a cat", "a dog", "a bus", "a tree", "a cup", "a key"].map((p) => multiPlan(p));
    for (const plan of unspecified) {
      expect(plan.colors.length).toBeGreaterThanOrEqual(3);
      expect(plan.colors.length).toBeLessThanOrEqual(8);
      expect(plan.coverage).toBeGreaterThanOrEqual(0.3);
      expect(plan.coverage).toBeLessThanOrEqual(0.6);
    }
    expect(new Set(unspecified.map((p) => p.colors.length)).size).toBeGreaterThan(1);
    for (let n = MULTI_COLORS.min; n <= MULTI_COLORS.max; n++) {
      const { colors } = multiPlan(`a ${n} colors subject`);
      // Pairwise apart (RGB distance) and none close to the white background.
      for (let i = 0; i < colors.length; i++) {
        expect(Math.min(...(colors[i] as readonly number[]))).toBeLessThan(200);
        for (let j = i + 1; j < colors.length; j++)
          expect(Math.hypot(...[0, 1, 2].map((k) => (colors[i]?.[k] ?? 0) - (colors[j]?.[k] ?? 0)))).toBeGreaterThan(
            40,
          );
      }
    }
  });

  test("an unknown model is a wiring error", () => {
    expect(() => fakeImage({ model: "fake-none", prompt: "x", size: "1024x1024" })).toThrow(/no model fake-none/);
  });

  test("scripted outcomes", async () => {
    const outcomes = [
      { kind: "REJECT", status: 400 },
      { kind: "UNKNOWN", cause: "TIMEOUT" },
      { kind: "NOT_PNG" },
      { kind: "WRONG_SIZE" },
      { kind: "NO_IMAGE" },
    ] as const;
    let next = 0;
    const fake = createFakeProvider({ script: async () => outcomes[next++] });
    expect(await fake.generate(request)).toEqual({ kind: "REJECTED", status: 400 });
    expect(await fake.generate(request)).toEqual({ kind: "UNKNOWN", cause: "TIMEOUT", status: null });
    const notPng = await fake.generate(request);
    expect(notPng.kind === "RECEIVED" && notPng.image !== null && pngSize(notPng.image)).toBeNull();
    const wrong = await fake.generate(request);
    expect(wrong.kind === "RECEIVED" && wrong.image !== null && pngSize(wrong.image)).toEqual({
      width: 16,
      height: 16,
    });
    const none = await fake.generate(request);
    expect(none.kind === "RECEIVED" && none.image).toBeNull();
  });
});

describe("the PNG check", () => {
  const png = solidPng(4, 3, [1, 2, 3]);

  test("reads the size of a valid file", () => {
    expect(pngSize(png)).toEqual({ width: 4, height: 3 });
  });

  test("refuses a bad signature, a broken CRC, a truncated file and bytes after IEND", () => {
    const badSignature = png.slice();
    badSignature[0] = 0;
    const badCrc = png.slice();
    badCrc[20] = (badCrc[20] as number) ^ 0xff;
    const trailing = new Uint8Array([...png, 0]);
    for (const bytes of [badSignature, badCrc, png.subarray(0, png.length - 4), trailing])
      expect(pngSize(bytes)).toBeNull();
  });
});
