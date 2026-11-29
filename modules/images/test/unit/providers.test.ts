// The static price table, the fake provider (deterministic flat-icon PNG of the requested size, its three band colors
// from the prompt, scripted failures, encoded with @erp4/sdk/png) and the PNG check every received image passes before it becomes evidence
// (`decodePng`).
import { createHash } from "node:crypto";
import { decodePng } from "@erp4/sdk/png";
import { describe, expect, test } from "vitest";
import { isFree, OPENAI_PRICES, PENDING_COST, tokenCost } from "../../domain/pricing.ts";
import { createFakeProvider, fakeColors, fakeImage, solidPng } from "../../infrastructure/fake-provider.ts";
import { pngSize } from "../../infrastructure/png.ts";

const request = { model: "fake-flat", prompt: "一只蓝色的猫", size: "1536x1024", quality: "low" } as const;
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
    const image = decodePng(fakeImage({ prompt: "a cat", size: "1024x1024" }));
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
