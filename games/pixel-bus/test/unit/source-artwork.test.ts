import { encodePng } from "@erp4/sdk/png";
import { expect, test } from "vitest";
import { sourceArtwork } from "../../src/server/products/source-artwork.ts";

const png = encodePng({ width: 7, height: 5, data: new Uint8Array(7 * 5 * 4).fill(200) });

test("source artwork is an independently reviewed, importable PNG product with measured pixel dimensions", () => {
  expect(sourceArtwork.review_required).toBe(true);
  expect(sourceArtwork.importable).toBe(true);
  expect(sourceArtwork.validate_content?.(png, { name: "test" })).toEqual([]);
  expect(sourceArtwork.measure_content?.(png)).toEqual({ width: 7, height: 5 });
  expect(sourceArtwork.validate_content?.(new Uint8Array([0, 1]), { name: "test" })).not.toEqual([]);
});
