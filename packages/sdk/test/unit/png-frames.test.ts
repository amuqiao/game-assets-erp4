// 帧素材工序（ADR-0042 §6）：面积平均缩放、内容框、网格挑选、网格转横条（对齐、空格、多画、触边、铺满）、九宫格规整
// （四角保真、边带沿拉伸方向均匀、边距放不下即报错）；同输入同输出。
import { describe, expect, test } from "vitest";
import {
  blankImage,
  contentBox,
  gridLayout,
  gridToStrip,
  joinStrip,
  nineSliceFit,
  pickGrid,
  type RgbaImage,
  resizeRgba,
} from "../../src/png/index.ts";

type Rgba = readonly [number, number, number, number];

const pixel = (image: RgbaImage, x: number, y: number): number[] => [
  ...image.data.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 4),
];

function fill(image: RgbaImage, x: number, y: number, width: number, height: number, color: Rgba): void {
  for (let yy = y; yy < y + height; yy++)
    for (let xx = x; xx < x + width; xx++) image.data.set(color, (yy * image.width + xx) * 4);
}

const RED: Rgba = [200, 30, 30, 255];
const BLUE: Rgba = [20, 40, 220, 255];

describe("resizeRgba", () => {
  test("area average: a 2×1 black-white pair becomes mid grey; transparent pixels do not darken colors", () => {
    const pair = blankImage(2, 1);
    pair.data.set([0, 0, 0, 255, 255, 255, 255, 255]);
    expect(pixel(resizeRgba(pair, 1, 1), 0, 0)).toEqual([128, 128, 128, 255]);
    const half = blankImage(2, 1);
    half.data.set([255, 0, 0, 255, 0, 0, 0, 0]);
    // Premultiplied: the color stays pure red, only alpha halves.
    expect(pixel(resizeRgba(half, 1, 1), 0, 0)).toEqual([255, 0, 0, 128]);
  });

  test("a solid image stays solid at any size, and the result is deterministic", () => {
    const solid = blankImage(7, 5);
    fill(solid, 0, 0, 7, 5, BLUE);
    for (const [w, h] of [
      [3, 2],
      [11, 13],
    ] as const) {
      const out = resizeRgba(solid, w, h);
      expect(new Set(Array.from({ length: w * h }, (_, p) => pixel(out, p % w, Math.floor(p / w)).join()))).toEqual(
        new Set([BLUE.join()]),
      );
    }
    expect(resizeRgba(solid, 3, 2).data).toEqual(resizeRgba(solid, 3, 2).data);
  });
});

describe("contentBox and pickGrid", () => {
  test("the box ignores faint alpha; an empty region has none", () => {
    const image = blankImage(10, 10);
    fill(image, 2, 3, 4, 5, RED);
    fill(image, 9, 9, 1, 1, [0, 0, 0, 10]);
    expect(contentBox(image)).toEqual({ x: 2, y: 3, width: 4, height: 5 });
    expect(contentBox(image, { x: 6, y: 0, width: 4, height: 10 })).toBeNull();
  });

  test("picks the grid whose cells are closest to the frame aspect, within 4×4", () => {
    const canvases = [
      { width: 1024, height: 1024 },
      { width: 1536, height: 1024 },
      { width: 1024, height: 1536 },
    ];
    const square = pickGrid(4, 1, canvases);
    expect([square.columns, square.rows, square.canvas.width, square.canvas.height]).toEqual([2, 2, 1024, 1024]);
    // Wide button states: one column of wide cells.
    const wide = pickGrid(3, 3, canvases);
    expect(wide.columns).toBe(1);
    expect(wide.cell.width / wide.cell.height).toBeGreaterThan(2);
    // One tall frame goes to the portrait canvas.
    expect(pickGrid(1, 0.6, canvases).canvas).toEqual({ width: 1024, height: 1536 });
    expect(() => pickGrid(17, 1, canvases)).toThrow(RangeError);
  });
});

describe("gridToStrip", () => {
  // A 2×2 grid of 40×40 cells; subjects of different sizes at different places in their cells.
  const layout = gridLayout(2, 2, { width: 80, height: 80 });
  const sheet = () => {
    const image = blankImage(80, 80);
    fill(image, 5, 10, 10, 20, RED); // cell 0: 10×20
    fill(image, 40 + 20, 5, 10, 10, BLUE); // cell 1: 10×10, high up
    fill(image, 8, 40 + 8, 20, 20, RED); // cell 2: 20×20
    return image;
  };

  test("frames share one scale, sit bottom-centred on the padding line; empty and extra cells are read out", () => {
    const result = gridToStrip(sheet(), layout, {
      frames: 3,
      frame_width: 20,
      frame_height: 20,
      alpha: true,
      padding: 0.1,
    });
    expect([result.strip.width, result.strip.height]).toEqual([60, 20]);
    // The largest box (20 tall, 20 wide) fills the 16×16 available area: scale 0.8.
    expect(result.scale).toBeCloseTo(0.8);
    expect(result.empty).toEqual([]);
    expect(result.extra).toEqual([]);
    // Every frame's lowest content row is the baseline (20 − 2 = 18, last row 17), whatever its height in the cell.
    for (let f = 0; f < 3; f++) {
      const box = contentBox(result.strip, { x: f * 20, y: 0, width: 20, height: 20 });
      expect(box && box.y + box.height).toBe(18);
      // Horizontally centred.
      expect(box && Math.abs(box.x - f * 20 + box.x + box.width - (f + 1) * 20)).toBeLessThanOrEqual(1);
    }
    expect(result.strip.data).toEqual(
      gridToStrip(sheet(), layout, { frames: 3, frame_width: 20, frame_height: 20, alpha: true, padding: 0.1 }).strip
        .data,
    );
  });

  test("the center anchor centres every frame on both axes; the default stays bottom", () => {
    const options = { frames: 3, frame_width: 20, frame_height: 20, alpha: true, padding: 0.1 } as const;
    const centred = gridToStrip(sheet(), layout, { ...options, anchor: "center" });
    for (let f = 0; f < 3; f++) {
      const box = contentBox(centred.strip, { x: f * 20, y: 0, width: 20, height: 20 });
      expect(box && Math.abs(box.y + (box.y + box.height) - 20)).toBeLessThanOrEqual(1);
      expect(box && Math.abs(box.x - f * 20 + (box.x + box.width - (f + 1) * 20))).toBeLessThanOrEqual(1);
    }
    expect(gridToStrip(sheet(), layout, { ...options, anchor: "bottom" }).strip.data).toEqual(
      gridToStrip(sheet(), layout, options).strip.data,
    );
    expect(centred.scale).toBeCloseTo(0.8);
  });

  test("an empty frame cell and a drawn cell past the frames are both reported", () => {
    const image = sheet();
    const result = gridToStrip(image, layout, {
      frames: 4,
      frame_width: 10,
      frame_height: 10,
      alpha: true,
      padding: 0,
    });
    expect(result.empty).toEqual([3]);
    const fewer = gridToStrip(image, layout, { frames: 2, frame_width: 10, frame_height: 10, alpha: true, padding: 0 });
    expect(fewer.extra).toEqual([2]);
  });

  test("content touching its cell edge is flagged", () => {
    const image = blankImage(80, 80);
    fill(image, 30, 10, 10, 10, RED); // runs into the right edge of cell 0
    const [cell] = gridToStrip(image, layout, {
      frames: 1,
      frame_width: 8,
      frame_height: 8,
      alpha: true,
      padding: 0,
    }).cells;
    expect(cell?.touches_edge).toBe(true);
  });

  test("opaque frames fill the frame from a centred crop of the cell's aspect", () => {
    const image = blankImage(80, 80);
    fill(image, 0, 0, 80, 80, BLUE);
    const result = gridToStrip(image, layout, {
      frames: 2,
      frame_width: 30,
      frame_height: 15,
      alpha: false,
      padding: 0,
    });
    expect([result.strip.width, result.strip.height]).toEqual([60, 15]);
    expect(pixel(result.strip, 0, 0)).toEqual([...BLUE]);
    expect(pixel(result.strip, 59, 14)).toEqual([...BLUE]);
  });
});

describe("nineSliceFit", () => {
  test("a side that bulges in the middle is flattened to the corners' profile, so band and corners join", () => {
    // 30 × 30 opaque panel inset by 3 px; the left side bulges out to x = 0 in its middle rows only.
    const source = blankImage(30, 30);
    for (let y = 3; y < 27; y++) for (let x = 3; x < 27; x++) source.data.set([200, 180, 150, 255], (y * 30 + x) * 4);
    for (let y = 12; y < 18; y++) for (let x = 0; x < 3; x++) source.data.set([200, 180, 150, 255], (y * 30 + x) * 4);
    const { image, residual } = nineSliceFit(source, 30, 60, { top: 10, right: 10, bottom: 10, left: 10 });
    for (let y = 10; y < 50; y++) expect(image.data[(y * 30 + 0) * 4 + 3]).toBe(0);
    expect(image.data[(30 * 30 + 8) * 4 + 3]).toBe(255);
    expect(residual.left).toBeGreaterThan(0);
  });

  // A 60×60 panel: a 10-pixel red frame, a noisy top band, a blue centre.
  const panel = () => {
    const image = blankImage(60, 60);
    fill(image, 0, 0, 60, 60, RED);
    fill(image, 10, 10, 40, 40, BLUE);
    for (let x = 10; x < 50; x += 2) fill(image, x, 0, 1, 10, [255, 255, 255, 255]);
    return image;
  };

  test("output has the delivery size; corners keep their color; bands become uniform along the stretch", () => {
    const { image, scale, residual } = nineSliceFit(panel(), 40, 20, { top: 4, right: 4, bottom: 4, left: 4 });
    expect([image.width, image.height]).toEqual([40, 20]);
    expect(scale).toBeCloseTo(2 / 3, 3);
    expect(pixel(image, 0, 0)).toEqual([...RED]);
    expect(pixel(image, 39, 19)).toEqual([...RED]);
    expect(pixel(image, 20, 10)).toEqual([...BLUE]);
    // The striped top band was uneven before and is one color per row after.
    expect(residual.top).toBeGreaterThan(0);
    for (let y = 0; y < 4; y++)
      expect(new Set(Array.from({ length: 32 }, (_, i) => pixel(image, 4 + i, y).join())).size).toBe(1);
    expect(residual.left).toBe(0);
  });

  test("a slice that does not fit is refused", () => {
    expect(() => nineSliceFit(panel(), 20, 20, { top: 2, right: 10, bottom: 2, left: 10 })).toThrow(RangeError);
  });

  test("joinStrip lays equal frames left to right", () => {
    const a = blankImage(2, 3);
    fill(a, 0, 0, 2, 3, RED);
    const b = blankImage(2, 3);
    fill(b, 0, 0, 2, 3, BLUE);
    const strip = joinStrip([a, b]);
    expect([strip.width, strip.height, pixel(strip, 1, 0), pixel(strip, 2, 2)]).toEqual([4, 3, [...RED], [...BLUE]]);
    expect(() => joinStrip([a, blankImage(3, 3)])).toThrow(RangeError);
  });
});
