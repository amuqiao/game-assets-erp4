// 补纹路（B2-0005 §4.3，R63）：前景格锁定、确定性、颜色预算、按「命中 → 损失 → 观感」挑。
import { describe, expect, test } from "vitest";
import {
  artSizeByKey,
  BACKDROP_LAYOUTS,
  backdropColorRange,
  backdropIndex,
  backdropPalette,
  backdropParams,
  fillBackdrop,
  paintBackdrop,
} from "../../src/server/index.ts";

const grid = (rows: readonly string[]) => ({ width: (rows[0] as string).length, height: rows.length, rows });
const fill = (w: number, h: number, cell: (x: number, y: number) => string) =>
  grid(Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => cell(x, y)).join("")));

// 24×28 的前景：中间一块四色的「角色」，四周空格。
const foreground = fill(24, 28, (x, y) => {
  if (x < 5 || x > 18 || y < 4 || y > 25) return ".";
  if (y < 10) return "a"; // 黑
  if (x < 10) return "d"; // 白
  if (y > 20) return "c"; // 灰
  return "b";
});
const size = artSizeByKey("s24x28");

describe("paintBackdrop", () => {
  test("never changes a foreground cell, whatever the layout, block, colours or outline", () => {
    const pool = backdropPalette(foreground);
    for (let n = 0; n < 40; n++) {
      const params = backdropParams(7n, n, pool, 2 + (n % 2));
      const painted = paintBackdrop(foreground, params);
      const before = foreground.rows.join("");
      const after = painted.rows.join("");
      for (let i = 0; i < before.length; i++) if (before[i] !== ".") expect(after[i]).toBe(before[i]);
      expect(after).not.toContain(".");
    }
  });

  test("every layout gives each colour index in range and depends on the canvas position only", () => {
    for (const layout of BACKDROP_LAYOUTS)
      for (let x = -3; x < 20; x++)
        for (let y = 0; y < 20; y++) {
          const i = backdropIndex(layout, x, y, 4, 3, 2);
          expect(i).toBeGreaterThanOrEqual(0);
          expect(i).toBeLessThan(3);
        }
  });

  test("the outline takes the darkest foreground colour, only on cells touching the foreground", () => {
    const params = { ...backdropParams(1n, 0, backdropPalette(foreground), 2), outline: true };
    const painted = paintBackdrop(foreground, params);
    // (4, 12) 贴着前景左边，(0, 0) 不贴。
    expect((painted.rows[12] as string)[4]).toBe("a");
    expect(params.colors).toContain((painted.rows[0] as string)[0]);
  });
});

describe("holes", () => {
  test("a small hole inside the foreground takes the surrounding foreground colour; outline and pattern never reach it", () => {
    const ring = fill(24, 28, (x, y) =>
      x >= 8 && x <= 12 && y >= 8 && y <= 12 ? (x === 10 && y === 10 ? "." : "b") : ".",
    );
    for (const outline of [true, false]) {
      const painted = paintBackdrop(ring, { ...backdropParams(5n, 0, backdropPalette(ring), 2), outline });
      expect((painted.rows[10] as string)[10]).toBe("b");
    }
  });
});

describe("backdrop palette and colour budget", () => {
  test("the palette leaves out foreground colours and colours close to any of them", () => {
    const pool = backdropPalette(foreground);
    for (const k of ["a", "b", "c", "d"]) expect(pool).not.toContain(k);
    expect(pool.length).toBeGreaterThan(3);
  });

  test("the colour range keeps the total inside the size's interval", () => {
    const [lo, hi] = backdropColorRange(4, size);
    expect(4 + lo).toBeGreaterThanOrEqual(size.colors.min);
    expect(4 + hi).toBeLessThanOrEqual(size.colors.max);
    const [lo2, hi2] = backdropColorRange(size.colors.max - 1, size);
    expect(lo2).toBeGreaterThan(hi2);
  });
});

describe("fillBackdrop", () => {
  test("is deterministic for the same foreground, and another foreground gets other candidates", () => {
    const a = fillBackdrop(foreground, size, 0.9);
    const b = fillBackdrop(foreground, size, 0.9);
    const moved = grid(foreground.rows.map((r) => `.${r.slice(0, -1)}`));
    const c = fillBackdrop(moved, size, 0.9);
    if (!("backdrop" in a && "backdrop" in b && "backdrop" in c)) throw new Error("expected a backdrop");
    expect(b.backdrop).toEqual(a.backdrop);
    expect(c.backdrop.tried.map((x) => x.params)).not.toEqual(a.backdrop.tried.map((x) => x.params));
  });

  test("tries candidates from the best look down and stops at the first hit; that equals hit → loss → look over all", () => {
    const r = fillBackdrop(foreground, size, 0.9);
    if (!("backdrop" in r)) throw new Error(r.problem);
    const { tried, chosen } = r.backdrop;
    const looks = tried.map((c) => c.look);
    expect(looks).toEqual([...looks].sort((x, y) => x - y));
    const pick = tried.find((c) => c.n === chosen) as (typeof tried)[number];
    if (pick.hit) {
      expect(tried.at(-1)).toBe(pick);
      expect(tried.slice(0, -1).every((c) => !c.hit)).toBe(true);
    } else {
      expect(tried).toHaveLength(r.backdrop.valid);
      expect(tried.every((c) => c.loss >= pick.loss)).toBe(true);
    }
    expect(r.backdrop.picture.hit).toBe(pick.hit);
    expect(r.backdrop.grid.rows.join("")).not.toContain(".");
  });

  test("a grid with no empty cell, or a foreground that leaves no room in the colour budget, is reported", () => {
    expect(
      fillBackdrop(
        fill(24, 28, () => "a"),
        size,
        1,
      ),
    ).toEqual({ problem: expect.stringContaining("没有空格") });
    const crowded = fill(24, 28, (x, y) => (y < 2 ? "." : ("abcdefghijk"[x % 11] as string)));
    expect(fillBackdrop(crowded, size, 1)).toEqual({ problem: expect.stringContaining("前景颜色太多") });
    // 38×52 至少 6 色：两色前景加至多 3 色纹路也不够。
    const sparse = fill(38, 52, (x, y) => (x > 10 && x < 28 && y > 10 && y < 40 ? (y < 25 ? "a" : "d") : "."));
    expect(fillBackdrop(sparse, artSizeByKey("s38x52"), 1)).toEqual({ problem: expect.stringContaining("颜色不足") });
  });
});
