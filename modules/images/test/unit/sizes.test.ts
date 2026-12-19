import { describe, expect, test } from "vitest";
import { dimensionsOf, IMAGE_SIZES, isImageSize } from "../../domain/models.ts";
import { createFakeProvider } from "../../infrastructure/fake-provider.ts";
import { pngSize } from "../../infrastructure/png.ts";
import { CustomParams, GenerateParams } from "../../interface/jobs.ts";

const params = { prompt: "a small bus", quality: "medium" } as const;

describe("native canvas dimensions", () => {
  test.each([...IMAGE_SIZES, "1024x2048", "1024x2224", "1088x2368", "640x1024", "3840x2160", "800x2400", "2400x800"])(
    "accepts %s in generation and custom jobs",
    (size) => {
      expect(isImageSize(size)).toBe(true);
      expect(GenerateParams.parse({ ...params, size }).size).toBe(size);
      expect(CustomParams.parse({ ...params, size }).size).toBe(size);
    },
  );
  test.each([
    "1170x2532",
    "1024x2049",
    "1024x5000",
    "512x1024",
    "1024x512",
    "3840x3840",
    "640x2048",
    "1024x4096",
    "0x2048",
    "-1024x2048",
    "1024.5x2048",
    "01024x2048",
    "1024X2048",
    "1024x2048px",
    "1e3x2048",
  ])("rejects %s before image execution", (size) => {
    expect(isImageSize(size)).toBe(false);
    expect(GenerateParams.safeParse({ ...params, size }).success).toBe(false);
    expect(CustomParams.safeParse({ ...params, size }).success).toBe(false);
  });
  test.each(["1024x2048", "1024x2224", "3840x2160"] as const)(
    "the fake provider and evidence checker support native %s without adding presets",
    async (size) => {
      const outcome = await createFakeProvider().generate({
        ...params,
        size,
        model: "fake-flat",
        background: "opaque",
        references: [],
      });
      if (outcome.kind !== "RECEIVED" || outcome.image === null) throw Error("No fake image");
      expect(pngSize(outcome.image)).toEqual(dimensionsOf(size));
      expect(dimensionsOf("1024x2048")).toEqual({ width: 1024, height: 2048 });
      expect(IMAGE_SIZES).toEqual(["1024x1024", "1536x1024", "1024x1536", "1536x1536"]);
    },
  );
});
