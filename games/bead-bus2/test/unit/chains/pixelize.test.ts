// 像素画链路「像素化重绘」（B2-0016 §7）：保轮廓像素化的纯函数（细化、按明度的形态学、轮廓扩张、闭合描边）用合成图测；
// Job 读证据、同参数同种子同图、透明或坏证据按不准入失败。
import { encodePng, type RgbaImage } from "@erp4/sdk/png";
import { describe, expect, test } from "vitest";
import { artPixelize, pixelizeCandidates } from "../../../src/server/art/chains/pixelize/index.ts";
import {
  expansionWeight,
  type LabImage,
  morph,
  outlineExpansion,
  type PixelizeMethod,
  pixelize,
  resampleLab,
  thin,
} from "../../../src/server/art/chains/pixelize/pixelize.ts";
import { PALETTE } from "../../../src/shared/palette.ts";
import { snowman } from "../support/images.ts";
import { evidence, runLeaf } from "../support/jobs.ts";

const KEYS = new Set(PALETTE.map((c) => c.key));
const rgbOf = (key: string) => PALETTE.find((c) => c.key === key)?.rgb as readonly [number, number, number];

/** 白底上一个圆盘（默认红色），外圈是 `line` 像素宽的黑线（比一格窄）。 */
function ringImage(width: number, height: number, line: number, alpha = 255, fill = "j"): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  const [cx, cy, r] = [width / 2, height / 2, Math.min(width, height) * 0.3];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      const key = d <= r - line ? fill : d <= r ? "a" : "d";
      data.set([...rgbOf(key), alpha], (y * width + x) * 4);
    }
  return { width, height, data };
}

const fullFrame = (img: RgbaImage) => ({ x: 0, y: 0, w: img.width, h: img.height });
const options = (method: PixelizeMethod) => ({
  method,
  patch: 8,
  colors: 6,
  thickness: 2,
  line_lightness: 35,
  line_share: 0.15,
});

/** 从左上角沿四邻、不穿过 `wall` 色能走到的格。 */
function reachable(rows: readonly string[], wall: string): Set<string> {
  const seen = new Set<string>(["0,0"]);
  const stack: [number, number][] = [[0, 0]];
  while (stack.length > 0) {
    const [x, y] = stack.pop() as [number, number];
    for (const [nx, ny] of [
      [x + 1, y],
      [x - 1, y],
      [x, y + 1],
      [x, y - 1],
    ] as const) {
      const ch = rows[ny]?.[nx];
      if (ch === undefined || ch === wall || seen.has(`${nx},${ny}`)) continue;
      seen.add(`${nx},${ny}`);
      stack.push([nx, ny]);
    }
  }
  return seen;
}

describe("pure steps", () => {
  test("thinning leaves a one-cell-wide, still connected line", () => {
    const [w, h] = [12, 7];
    const mask = new Uint8Array(w * h);
    for (let y = 2; y < 5; y++) for (let x = 1; x < 11; x++) mask[y * w + x] = 1;
    const out = thin(mask, w, h);
    for (let x = 3; x < 9; x++) {
      const column = [0, 1, 2, 3, 4, 5, 6].filter((y) => out[y * w + x] === 1);
      expect(column).toHaveLength(1);
    }
  });

  test("morphology picks whole pixels by lightness (no invented colors)", () => {
    const img: LabImage = {
      width: 3,
      height: 1,
      L: Float32Array.from([80, 20, 60]),
      A: Float32Array.from([1, 2, 3]),
      B: Float32Array.from([4, 5, 6]),
    };
    const eroded = morph(img, "erode", "square", 1);
    expect([...eroded.L]).toEqual([20, 20, 20]);
    expect([...eroded.A]).toEqual([2, 2, 2]);
    const dilated = morph(img, "dilate", "cross", 1);
    expect([...dilated.L]).toEqual([80, 80, 60]);
    expect([...dilated.B]).toEqual([4, 4, 6]);
  });

  test("outline expansion thickens a thin dark line on a bright ground", () => {
    const img = ringImage(160, 160, 2, 255, "d");
    const work = resampleLab(img, fullFrame(img), 160, 160);
    const dark = (l: LabImage) => l.L.filter((v) => v < 35).length;
    const { weight } = expansionWeight(work, 8, 4);
    expect(dark(outlineExpansion(work, weight, 2))).toBeGreaterThan(dark(work));
  });
});

describe("pixelize", () => {
  const image = ringImage(380, 520, 5);

  test.each(["hybrid", "lines"] as const)("%s: a thin outline survives as a closed ring of beads", (method) => {
    const out = pixelize(image, fullFrame(image), 38, 52, options(method));
    expect(out.grid.rows).toHaveLength(52);
    for (const row of out.grid.rows) {
      expect(row).toHaveLength(38);
      for (const ch of row) expect(KEYS.has(ch)).toBe(true);
    }
    const inside = reachable(out.grid.rows, "a");
    // 圆心的红色格到不了角落：描边把里外隔开。
    expect(out.grid.rows[26]?.[19]).toBe("j");
    expect(inside.has("19,26")).toBe(false);
  });

  test("the same input gives the same grid, within the color budget", () => {
    const a = pixelize(image, fullFrame(image), 38, 52, options("expand"));
    const b = pixelize(image, fullFrame(image), 38, 52, options("expand"));
    expect(a).toEqual(b);
    expect(new Set(a.grid.rows.join("")).size).toBeLessThanOrEqual(6);
  });
});

describe("art_pixelize job", () => {
  const params = { evidence: ["ev-1"], size: "s24x28", candidates: 2, count: 1, seed: 7 };

  test("reads the evidence and produces the same artwork for the same seed", async () => {
    const run = () => runLeaf(artPixelize, params, { evidence: [evidence("ev-1", snowman())] });
    const [a, b] = [await run(), await run()];
    expect(a.items).toHaveLength(1);
    expect(a.items[0]?.attributes).toMatchObject({ chain: "art_pixelize", source_kind: "generated" });
    expect(a.items[0]?.content.bytes).toEqual(b.items[0]?.content.bytes);
  });

  test("more candidates keep the earlier ones (evidence × sub-cell shift)", () => {
    const images = [ringImage(240, 280, 4), ringImage(240, 280, 6, 255, "u")];
    const p = {
      ...options("hybrid"),
      size: "s24x28",
      candidates: 2,
      count: 1,
      pick_craft: "profile",
      evidence: ["a", "b"],
    };
    const two = pixelizeCandidates(images, p, 7);
    const five = pixelizeCandidates(images, { ...p, candidates: 5 }, 7);
    expect(five.slice(0, 2)).toEqual(two);
    expect(five[2]?.grid).not.toEqual(two[0]?.grid);
  });

  test("an image with transparent pixels is not admitted", async () => {
    const clear = encodePng(ringImage(64, 64, 2, 0));
    await expect(runLeaf(artPixelize, params, { evidence: [evidence("ev-1", clear)] })).rejects.toThrow(
      /BEAD_BUS2_ARTWORK_NOT_ADMITTED/,
    );
  });
});
