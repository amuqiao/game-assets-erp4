import { describe, expect, test } from "vitest";
import { blankImage, contactSheet, drawText, measureImage, type RgbaImage, textWidth } from "../../src/png/index.ts";

/** w × h 透明图，`fill(x, y)` 给出每个像素（undefined 为透明）。 */
function image(w: number, h: number, fill: (x: number, y: number) => readonly number[] | undefined): RgbaImage {
  const out = blankImage(w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const px = fill(x, y);
      if (px !== undefined) out.data.set(px, (y * w + x) * 4);
    }
  return out;
}

describe("measureImage", () => {
  test("a centred magenta disc: content box, alpha shares, all key, mirror-symmetric, no residue", () => {
    const disc = image(40, 30, (x, y) => ((x - 19.5) ** 2 + (y - 14.5) ** 2 <= 100 ? [255, 0, 255, 255] : undefined));
    const m = measureImage(disc);
    expect(m.width).toBe(40);
    expect(m.content).toEqual({ x: 10, y: 5, width: 20, height: 20 });
    expect(m.alpha.transparent + m.alpha.partial + m.alpha.opaque).toBeCloseTo(1, 3);
    expect(m.alpha.partial).toBe(0);
    expect(m.key_share).toBe(1);
    expect(m.symmetry).toEqual({ silhouette: 1, color: 1 });
    expect(m.despill_residue.pixels).toBe(0);
  });

  test("a shape heavier on one side reads less symmetric; key-tinted edge pixels count as residue", () => {
    const lopsided = image(30, 20, (x, y) => (x < 20 && (y >= 5 || x < 5) ? [40, 120, 200, 255] : undefined));
    expect(measureImage(lopsided).symmetry.silhouette).toBeLessThan(0.9);
    // 偏红的粉（色相离品红约 54°）：键色权重在 0 与 0.5 之间。
    const fringe = image(10, 10, (x) => (x === 0 ? [255, 40, 60, 128] : [30, 30, 30, 255]));
    const m = measureImage(fringe);
    expect(m.despill_residue.pixels).toBe(10);
    expect(m.alpha.partial).toBeCloseTo(0.1, 4);
  });

  test("a fully transparent image has no content and no symmetry", () => {
    expect(measureImage(blankImage(4, 4))).toMatchObject({
      content: null,
      symmetry: { silhouette: null, color: null },
    });
  });
});

describe("contactSheet", () => {
  test("lays images out in columns over the chosen ground, with labels and a title", () => {
    const red = image(20, 10, () => [255, 0, 0, 255]);
    const sheet = contactSheet(
      [
        { image: red, label: "a" },
        { image: red, label: "b" },
        { image: red, label: "c" },
      ],
      { columns: 2, background: [0, 0, 255], title: "T" },
    );
    const plain = contactSheet([{ image: red }, { image: red }, { image: red }], { columns: 2, background: "checker" });
    expect(sheet.width).toBe(plain.width);
    expect(sheet.height).toBeGreaterThan(plain.height);
    expect([...sheet.data].every((v, i) => i % 4 !== 3 || v === 255)).toBe(true);
  });

  test("shrinks every cell by one factor to stay within 2048 px", () => {
    const big = image(1500, 100, () => [0, 200, 0, 255]);
    const sheet = contactSheet([{ image: big }, { image: big }], { columns: 2, background: "checker" });
    expect(sheet.width).toBeLessThanOrEqual(2048);
  });

  test("drawText writes ink pixels within the text width", () => {
    const canvas = blankImage(40, 12);
    drawText(canvas, "Ab1", 1, 1, 2, [255, 255, 255]);
    let maxX = -1;
    for (let i = 0; i < canvas.data.length; i += 4) if (canvas.data[i + 3] === 255) maxX = Math.max(maxX, (i / 4) % 40);
    expect(maxX).toBeGreaterThan(0);
    expect(maxX).toBeLessThan(1 + textWidth("Ab1", 2));
  });
});
