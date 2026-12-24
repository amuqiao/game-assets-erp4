// 组图切分（ADR-0042 §6）：清 alpha 雾、实心区抬成不透明；按重心归格（越格的块整块归重心所在格）；粘连块在格线处劈开；
// 贴格边的小碎片丢掉；空格与多出物体列为问题；裁切留边、只带本块；整张一个缩放系数；fitContain 底边居中。
import { describe, expect, test } from "vitest";
import { blankImage, cleanAlpha, fitContain, type RgbaImage, sliceSheet } from "../../src/png/index.ts";

function rect(image: RgbaImage, x: number, y: number, w: number, h: number, rgba: readonly number[]) {
  for (let yy = y; yy < y + h; yy++)
    for (let xx = x; xx < x + w; xx++) image.data.set(rgba, (yy * image.width + xx) * 4);
}
const RED = [200, 30, 30, 255];
const BLUE = [30, 40, 200, 255];
const OPTIONS = { min_area: 20, padding: 2 };

/** 2 × 1 grid of 40 × 40 cells. */
const sheet = () => blankImage(80, 40);

describe("cleanAlpha", () => {
  test("haze far from solid pixels and very faint pixels go; edges stay; near-opaque becomes opaque", () => {
    const image = blankImage(20, 10);
    rect(image, 2, 2, 4, 4, [10, 10, 10, 250]);
    rect(image, 6, 2, 1, 4, [10, 10, 10, 40]); // edge next to solid: kept
    rect(image, 15, 2, 2, 2, [10, 10, 10, 40]); // haze far away: cleared
    rect(image, 7, 7, 1, 1, [10, 10, 10, 10]); // too faint: cleared
    const { image: out, readings } = cleanAlpha(image);
    expect(readings).toMatchObject({ haze_cleared: 5, lifted: 16 });
    expect(out.data[(2 * 20 + 2) * 4 + 3]).toBe(255);
    expect(out.data[(2 * 20 + 6) * 4 + 3]).toBe(40);
    expect(out.data[(2 * 20 + 15) * 4 + 3]).toBe(0);
  });
});

describe("sliceSheet", () => {
  test("one piece per cell, cropped with padding, carrying only its own pixels", () => {
    const image = sheet();
    rect(image, 10, 10, 20, 15, RED);
    rect(image, 50, 5, 10, 30, BLUE);
    const result = sliceSheet(image, { columns: 2, rows: 1 }, OPTIONS);
    expect(result.problems).toEqual([]);
    expect(result.pieces.map((p) => [p.cell, p.content, p.image.width, p.image.height, p.crosses])).toEqual([
      [0, { x: 10, y: 10, width: 20, height: 15 }, 24, 19, false],
      [1, { x: 50, y: 5, width: 10, height: 30 }, 14, 34, false],
    ]);
  });

  test("a piece reaching over the grid line belongs to the cell of its centroid, and is marked as crossing", () => {
    const image = sheet();
    rect(image, 10, 10, 34, 10, RED); // x 10–43: centroid in cell 1, 4 px into cell 2
    rect(image, 55, 10, 10, 10, BLUE);
    const result = sliceSheet(image, { columns: 2, rows: 1 }, OPTIONS);
    expect(result.problems).toEqual([]);
    expect(result.pieces[0]?.crosses).toBe(true);
    expect(result.pieces[0]?.content.width).toBe(34);
    expect(result.pieces[1]?.crosses).toBe(false);
  });

  test("two objects stuck together across the grid line are split there", () => {
    const image = sheet();
    rect(image, 15, 10, 25, 10, RED);
    rect(image, 40, 10, 25, 10, BLUE);
    const result = sliceSheet(image, { columns: 2, rows: 1 }, OPTIONS);
    expect(result.problems).toEqual([]);
    expect(result.pieces.map((p) => [p.split, p.content.x, p.content.width])).toEqual([
      [true, 15, 25],
      [true, 40, 25],
    ]);
  });

  test("one block spread evenly over four cells is split into four pieces", () => {
    const image = blankImage(80, 80);
    rect(image, 10, 10, 60, 60, RED);
    const result = sliceSheet(image, { columns: 2, rows: 2 }, OPTIONS);
    expect(result.problems).toEqual([]);
    expect(result.pieces.map((p) => [p.cell, p.split, p.area])).toEqual([
      [0, true, 900],
      [1, true, 900],
      [2, true, 900],
      [3, true, 900],
    ]);
  });

  test("a small fragment at the cell edge is dropped; a stray dot is noise", () => {
    const image = sheet();
    rect(image, 10, 10, 20, 20, RED);
    rect(image, 41, 10, 4, 6, RED); // 24 px touching cell 2's left edge: neighbour spill
    rect(image, 55, 10, 15, 15, BLUE);
    rect(image, 70, 35, 2, 2, BLUE); // 4 px: noise
    const result = sliceSheet(image, { columns: 2, rows: 1 }, OPTIONS);
    expect(result.problems).toEqual([]);
    expect(result.cells[1]).toEqual({ cell: 1, pieces: 1, dropped: [24], noise: 1 });
    // The crop of cell 2 carries no pixel of the dropped fragment.
    const piece = result.pieces[1];
    expect(piece?.content).toEqual({ x: 55, y: 10, width: 15, height: 15 });
  });

  test("an empty cell and an extra object are both reported; no pieces are cut", () => {
    const image = sheet();
    rect(image, 2, 10, 12, 12, RED);
    rect(image, 22, 10, 12, 12, RED);
    const result = sliceSheet(image, { columns: 2, rows: 1 }, OPTIONS);
    expect(result.problems).toEqual(["cell 1 has 2 pieces (expected 1), areas 144, 144", "cell 2 is empty"]);
    expect(result.pieces).toEqual([]);
  });

  test("a cell expected empty must stay empty; it yields no piece", () => {
    const image = sheet();
    rect(image, 10, 10, 20, 20, RED);
    expect(sliceSheet(image, { columns: 2, rows: 1, expected: [1, 0] }, OPTIONS).pieces.map((p) => p.cell)).toEqual([
      0,
    ]);
    rect(image, 50, 10, 20, 20, BLUE);
    expect(sliceSheet(image, { columns: 2, rows: 1, expected: [1, 0] }, OPTIONS).problems).toEqual([
      "cell 2 should be empty, has 1 pieces",
    ]);
  });

  test("one scale for the whole sheet keeps relative sizes", () => {
    const image = sheet();
    rect(image, 10, 10, 20, 20, RED);
    rect(image, 50, 10, 10, 10, BLUE);
    const result = sliceSheet(image, { columns: 2, rows: 1 }, { ...OPTIONS, padding: 0, scale: 0.5 });
    expect(result.pieces.map((p) => [p.image.width, p.image.height])).toEqual([
      [10, 10],
      [5, 5],
    ]);
  });
});

test("fitContain scales down to fit, bottom-aligned and centred; never scales up", () => {
  const image = blankImage(20, 10);
  rect(image, 0, 0, 20, 10, RED);
  const out = fitContain(image, 10, 10);
  expect([out.width, out.height]).toEqual([10, 10]);
  expect(out.data[(4 * 10 + 5) * 4 + 3]).toBe(0);
  expect(out.data[(9 * 10 + 5) * 4 + 3]).toBe(255);
  const small = fitContain(blankImage(4, 4), 10, 10);
  expect([small.width, small.height]).toEqual([10, 10]);
});

test("fitContain with the center anchor centres on both axes; bottom stays the default", () => {
  const image = blankImage(10, 10);
  rect(image, 0, 0, 10, 10, RED);
  const alphaAt = (out: RgbaImage, x: number, y: number) => out.data[(y * out.width + x) * 4 + 3];
  const center = fitContain(image, 30, 20, "center");
  expect([alphaAt(center, 15, 5), alphaAt(center, 15, 14), alphaAt(center, 15, 4), alphaAt(center, 15, 15)]).toEqual([
    255, 255, 0, 0,
  ]);
  expect([alphaAt(center, 10, 10), alphaAt(center, 19, 10), alphaAt(center, 9, 10), alphaAt(center, 20, 10)]).toEqual([
    255, 255, 0, 0,
  ]);
  expect(fitContain(image, 30, 30).data).toEqual(fitContain(image, 30, 30, "bottom").data);
  expect(alphaAt(fitContain(image, 30, 30), 15, 29)).toBe(255);
});

describe("sliceSheet spans", () => {
  /** 3 × 2 grid of 40 × 40 cells: a wide bar over cells 1–2 (top row), items in cell 3, 4, 5. */
  const wide = () => {
    const image = blankImage(120, 80);
    rect(image, 5, 10, 70, 20, RED); // crosses the line at x = 40 and sits in cells 0–1
    rect(image, 90, 10, 20, 20, BLUE);
    rect(image, 10, 50, 20, 20, BLUE);
    rect(image, 50, 50, 20, 20, RED);
    rect(image, 90, 50, 20, 20, BLUE);
    return image;
  };

  test("without spans a wide piece spanning two cells is split at the grid line", () => {
    const result = sliceSheet(wide(), { columns: 3, rows: 2, expected: [1, 0, 1, 1, 1, 1] }, OPTIONS);
    expect(result.problems.length).toBeGreaterThan(0);
  });

  test("a declared span keeps the wide piece whole, owned by the region's first cell, and covered cells are not judged", () => {
    const result = sliceSheet(
      wide(),
      { columns: 3, rows: 2, expected: [1, 0, 1, 1, 1, 1], spans: [{ cell: 0, columns: 2, rows: 1 }] },
      OPTIONS,
    );
    expect(result.problems).toEqual([]);
    const bar = result.pieces.find((p) => p.cell === 0);
    expect(bar?.content).toEqual({ x: 5, y: 10, width: 70, height: 20 });
    expect(bar?.crosses).toBe(false);
    expect(bar?.split).toBe(false);
    expect(result.pieces.map((p) => p.cell)).toEqual([0, 2, 3, 4, 5]);
    expect(result.cells[1]).toMatchObject({ pieces: 0 });
  });

  test("a piece sticking out of the whole region still crosses; bad spans throw", () => {
    const image = wide();
    rect(image, 5, 10, 80, 20, RED);
    const result = sliceSheet(
      image,
      { columns: 3, rows: 2, expected: [1, 0, 1, 1, 1, 1], spans: [{ cell: 0, columns: 2, rows: 1 }] },
      OPTIONS,
    );
    expect(result.pieces.find((p) => p.cell === 0)?.crosses).toBe(true);
    const bad = (spans: { cell: number; columns: number; rows: number }[]) => () =>
      sliceSheet(blankImage(120, 80), { columns: 3, rows: 2, spans }, OPTIONS);
    expect(bad([{ cell: 2, columns: 2, rows: 1 }])).toThrow(RangeError);
    expect(
      bad([
        { cell: 0, columns: 2, rows: 1 },
        { cell: 1, columns: 2, rows: 1 },
      ]),
    ).toThrow(RangeError);
  });
});

test("grid mode respects a span without copying adjacent ink into the padding", () => {
  const image = blankImage(120, 40);
  rect(image, 2, 8, 15, 20, RED);
  rect(image, 62, 8, 18, 20, RED);
  rect(image, 80, 8, 20, 20, BLUE);
  rect(image, 80, 8, 1, 20, [30, 40, 200, 48]);
  const result = sliceSheet(
    image,
    { columns: 3, rows: 1, spans: [{ cell: 0, columns: 2, rows: 1 }], mode: "grid" },
    OPTIONS,
  );
  expect(result.problems).toEqual([]);
  expect(result.pieces.map((p) => [p.cell, p.content.width])).toEqual([
    [0, 78],
    [2, 19],
  ]);
  expect(result.pieces[1]?.image.data.some((value, index) => index % 4 === 3 && value === 48)).toBe(true);
  for (const piece of result.pieces) {
    const bytes = piece.image.data;
    for (let i = 0; i < bytes.length; i += 4)
      if (bytes[i + 3]) expect(bytes[i]).toBe(piece.cell === 0 ? RED[0] : BLUE[0]);
  }
  expect(
    sliceSheet(image, { columns: 3, rows: 1, expected: [1, 0, 1], mode: "grid" }, OPTIONS).problems.join(),
  ).toMatch(/should be empty/);
});
