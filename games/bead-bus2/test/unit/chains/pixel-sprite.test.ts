// 像素画链路「程序角色」与「花纹 + 图标」（B2-0016 §7）：同参数同种子同网格、加候选不改前面的、各尺寸铺满且调色板键
// 合法、颜色数在尺寸区间内；共用小件（外圈描边闭合、泊松盘最小间距、壁纸群代表格、图标模板）的定义。可调默认值与读数不进断言。
import { describe, expect, test } from "vitest";
import { gridStats } from "../../../src/server/art/admission.ts";
import { CHAIN_SIZES } from "../../../src/server/art/chains/kit.ts";
import { Canvas, outerRing, poissonDisk } from "../../../src/server/art/chains/pixel-sprite/common.ts";
import { ICONS } from "../../../src/server/art/chains/pixel-sprite/icons.ts";
import {
  PatternMotifParams,
  patternMotifCandidates,
  representative,
  WALLPAPER_GROUPS,
} from "../../../src/server/art/chains/pixel-sprite/pattern-motif.ts";
import { SdfSpriteParams, sdfSpriteCandidates } from "../../../src/server/art/chains/pixel-sprite/sdf-sprite.ts";
import { artSizeByKey } from "../../../src/server/art/sizes.ts";
import { PALETTE } from "../../../src/shared/palette.ts";
import { SplitMix64 } from "../../../src/shared/random.ts";

const KEYS = new Set(PALETTE.map((c) => c.key));

const chains = [
  { name: "art_sdf_sprite", params: SdfSpriteParams, make: sdfSpriteCandidates },
  { name: "art_pattern_motif", params: PatternMotifParams, make: patternMotifCandidates },
] as const;

describe.each(chains)("$name", ({ params, make }) => {
  const p = (over: Record<string, unknown>) => params.parse({ candidates: 3, ...over }) as never;

  test("same params and seed give the same grids", () => {
    const size = artSizeByKey("s38x52");
    expect(make(p({}), size, 11)).toEqual(make(p({}), size, 11));
  });

  test("adding candidates keeps the earlier ones", () => {
    const size = artSizeByKey("s38x52");
    const three = make(p({}), size, 5);
    const five = make(p({ candidates: 5 }), size, 5);
    expect(five.slice(0, 3).map((c) => c.grid)).toEqual(three.map((c) => c.grid));
  });

  test.each(CHAIN_SIZES)("fills %s with palette keys and stays inside the size's color range", (key) => {
    const size = artSizeByKey(key);
    for (const c of make(p({ candidates: 4 }), size, 3)) {
      expect(c.grid.width).toBe(size.width);
      expect(c.grid.height).toBe(size.height);
      expect(c.grid.rows).toHaveLength(size.height);
      for (const row of c.grid.rows) {
        expect(row).toHaveLength(size.width);
        for (const ch of row) expect(KEYS.has(ch)).toBe(true);
      }
      const { colors } = gridStats(c.grid);
      expect(colors).toBeGreaterThanOrEqual(size.colors.min);
      expect(colors).toBeLessThanOrEqual(size.colors.max);
    }
  });
});

describe("shared pieces", () => {
  test("the outer ring closes the mask: inside cannot reach outside through four-neighbour steps", () => {
    const rng = new SplitMix64(9n);
    const [w, h] = [20, 20];
    for (let round = 0; round < 20; round++) {
      const mask = new Uint8Array(w * h);
      for (let y = 4; y < 16; y++) for (let x = 4; x < 16; x++) if (rng.below(3) > 0) mask[y * w + x] = 1;
      for (const neighbors of [4, 8] as const) {
        const ring = outerRing(mask, w, h, neighbors);
        // 从画边出发沿非掩码非外圈格四邻扩展，碰不到掩码格。
        const seen = new Uint8Array(w * h);
        const queue: number[] = [];
        for (let i = 0; i < w * h; i++) {
          const [x, y] = [i % w, Math.floor(i / w)];
          if ((x === 0 || y === 0 || x === w - 1 || y === h - 1) && ring[i] === 0) {
            seen[i] = 1;
            queue.push(i);
          }
        }
        for (let head = 0; head < queue.length; head++) {
          const i = queue[head] as number;
          expect(mask[i]).toBe(0);
          const [x, y] = [i % w, Math.floor(i / w)];
          for (const [nx, ny] of [
            [x + 1, y],
            [x - 1, y],
            [x, y + 1],
            [x, y - 1],
          ] as const) {
            const j = ny * w + nx;
            if (nx < 0 || ny < 0 || nx >= w || ny >= h || seen[j] === 1 || ring[j] === 1) continue;
            seen[j] = 1;
            queue.push(j);
          }
        }
      }
    }
  });

  test("poisson disk samples keep the minimum distance and stay inside", () => {
    const points = poissonDisk(38, 52, 6, new SplitMix64(4n), [10, 10]);
    expect(points.length).toBeGreaterThan(1);
    for (const [i, a] of points.entries()) {
      expect(a[0]).toBeGreaterThanOrEqual(0);
      expect(a[0]).toBeLessThan(38);
      for (const b of points.slice(i + 1)) expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeGreaterThanOrEqual(6);
    }
  });

  test.each(WALLPAPER_GROUPS)("wallpaper group %s maps each orbit to one representative", (group) => {
    const t = 7;
    const m = t - 1;
    const images: Record<string, (x: number, y: number) => [number, number][]> = {
      p1: () => [],
      p2: (x, y) => [[m - x, m - y]],
      pm: (x, y) => [[m - x, y]],
      pmm: (x, y) => [
        [m - x, y],
        [x, m - y],
      ],
      p4: (x, y) => [[m - y, x]],
      p4m: (x, y) => [
        [m - y, x],
        [m - x, y],
      ],
    };
    for (let y = 0; y < t; y++)
      for (let x = 0; x < t; x++) {
        const r = representative(group, t, x, y);
        expect(representative(group, t, r[0], r[1])).toEqual(r);
        for (const [ix, iy] of (images[group] as (x: number, y: number) => [number, number][])(x, y))
          expect(representative(group, t, ix, iy)).toEqual(r);
      }
  });

  test("icon templates are rectangles of 5 to 14 cells using known glyphs", () => {
    for (const icon of ICONS) {
      const widths = new Set(icon.rows.map((r) => r.length));
      expect(widths.size).toBe(1);
      const span = Math.max(icon.rows.length, ...widths);
      expect(span).toBeGreaterThanOrEqual(5);
      expect(span).toBeLessThanOrEqual(14);
      for (const row of icon.rows) expect(row).toMatch(/^[.1-8]+$/);
    }
  });

  test("the canvas reads back rows", () => {
    const c = new Canvas(3, 2, "a");
    c.set(1, 1, "b");
    c.set(9, 9, "c");
    expect(c.rows()).toEqual(["aaa", "aba"]);
  });
});
