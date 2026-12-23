import { readdirSync, readFileSync } from "node:fs";
import { encodePng } from "@erp4/sdk/png";
import { expect, test } from "vitest";

const entry = new URL("../../builders/frame.mjs", import.meta.url).href;
const { checkBorder, matchReference, hash } = await import(entry);
const dir = new URL("../../builders/frame-v2/", import.meta.url);
const read = (name: string) => JSON.parse(readFileSync(new URL(name, dir), "utf8"));

test("the sealed frame package includes all themes and reserves a full-size transparent exit", () => {
  const spec = read("builder.json"),
    guide = read("frame.json");
  expect(readdirSync(dir).sort()).toEqual(["builder.json", ...spec.files].sort());
  expect(spec.params.theme.sort()).toEqual(Object.keys(guide.themes).sort());
  expect(spec.outputs.BORDER).toEqual({
    model: true,
    size: [guide.width * guide.density, guide.height * guide.density],
  });
  expect(guide.opening).toBeLessThan(guide.clear);
  expect(guide.clear).toBeLessThan(guide.crown);
  expect(guide.crown).toBeLessThan(guide.footStart);
  expect(guide.footStart).toBeLessThan(guide.turn);
  expect(guide.turn + guide.capDepth).toBeLessThan(guide.height);
  expect(guide.railInk).toBeLessThan(guide.side * guide.density);
});

test("both rails must cover the full span before the turn and clear the exit afterwards", () => {
  const guide = {
    width: 40,
    height: 60,
    density: 1,
    side: 9,
    railInk: 7,
    crown: 10,
    opening: 7,
    clear: 9,
    turn: 50,
    capDepth: 5,
  };
  const { width, height, turn, railInk } = guide;
  const data = new Uint8Array(width * height * 4);
  const alpha = (x: number, y: number) => 4 * (y * width + x) + 3;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const edge = Math.min(x, width - 1 - x);
      if (y < guide.opening || edge < railInk - 2 * Math.max(0, y - turn)) data[alpha(x, y)] = 255;
    }
  const check = () => checkBorder(encodePng({ width, height, data }), guide);
  expect(check).not.toThrow();
  for (const [x, y] of [
    [0, turn - 1],
    [width - 1, turn - 1],
    [width - railInk, turn - 2],
    [width / 2, guide.clear],
    [2, height - 1],
  ] as const) {
    const i = alpha(x, y);
    data[i] = 255 - (data[i] as number);
    expect(check).toThrow();
    data[i] = 255 - (data[i] as number);
  }
  data.fill(0, 4 * width * turn);
  expect(check).toThrow(/rounded feet/);
});

test("preserving an original requires both the original bytes and every RGBA channel", () => {
  const data = new Uint8Array([255, 20, 30, 255, 42, 43, 44, 0]);
  const image = () => encodePng({ width: 2, height: 1, data });
  const original = image();
  const ref = { png: hash(original), rgba: hash(data) };
  expect(matchReference(original, ref, original)).toBe(ref.rgba);
  expect(matchReference(original)).toBe(ref.rgba);
  expect(() => matchReference(original, ref)).toThrow(/original PNG/);
  data[4] = 0;
  expect(() => matchReference(image(), ref, original)).toThrow(/RGBA/);
  expect(() => matchReference(original, ref, image())).toThrow(/reference PNG/);
});
