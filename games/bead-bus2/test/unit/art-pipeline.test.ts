// 画作管线（B2-0005 §3–§4、B2-0011 §4）：三张设计夹具（品红底白色雪人、带镂空的甜甜圈、含近背景色的主体）、按行选网格、
// 颜色合并（色差最近、少并多）、准入逐条、失败路径与确定性。
import { encodePng } from "@erp4/sdk/png";
import { describe, expect, test } from "vitest";
import {
  admissionChecks,
  artPrompt,
  assessImage,
  chooseCandidate,
  deltaE2000,
  type Grid,
  mergeColors,
  PALETTE_LAB,
  paletteDistance,
  rgbToLab,
} from "../../src/server/index.ts";
import { curveRowByKey, feasibleCars, PALETTE, rowBeads } from "../../src/shared/index.ts";
import {
  donut,
  gradient,
  MAGENTA,
  nearBackground,
  PINK_PURPLE,
  paint,
  type Rgb,
  rect,
  sectors,
  snowman,
  tiny,
} from "./support/images.ts";

const grid = (rows: string[]): Grid => ({ width: rows[0]?.length ?? 0, height: rows.length, rows });
const count = (g: Grid, key: string) => [...g.rows.join("")].filter((c) => c === key).length;
const beadsOf = (g: Grid) => g.rows.join("").replaceAll(".", "").length;

describe("color distance", () => {
  test("CIEDE2000 matches the Sharma–Wu–Dalal (2005) test pairs", () => {
    const pairs: [[number, number, number], [number, number, number], number][] = [
      [[50, 2.6772, -79.7751], [50, 0, -82.7485], 2.0425],
      [[50, 0, 0], [50, -1, 2], 2.3669],
      [[50, 2.49, -0.001], [50, -2.49, 0.0009], 7.1792],
      [[50, 2.5, 0], [73, 25, -18], 27.1492],
      [[60.2574, -34.0099, 36.2677], [60.4626, -34.1751, 39.4387], 1.2644],
      [[2.0776, 0.0795, -1.135], [0.9033, -0.0636, -0.5514], 0.9082],
    ];
    for (const [a, b, want] of pairs) {
      expect(deltaE2000(a, b)).toBeCloseTo(want, 4);
      expect(deltaE2000(b, a)).toBeCloseTo(want, 4);
    }
    const white = rgbToLab(255, 255, 255);
    expect(white[0]).toBeCloseTo(100, 3);
    expect(Math.abs(white[1]) + Math.abs(white[2])).toBeLessThan(0.01);
  });

  test("the 25-color palette keeps every pair at least 12 apart", () => {
    expect(PALETTE).toHaveLength(25);
    expect(new Set(PALETTE.map((c) => c.key)).size).toBe(25);
    for (let i = 0; i < PALETTE.length; i++)
      for (let j = i + 1; j < PALETTE.length; j++) expect(paletteDistance(i, j)).toBeGreaterThanOrEqual(12);
  });
});

describe("the three design fixtures", () => {
  test("① a white subject on magenta is kept: the background comes from the edges, not from brightness", () => {
    const a = assessImage(snowman(), curveRowByKey("p3"));
    expect(a.background).toEqual({ kind: "COLOR", hex: "#ff00ff", purity: 1 });
    expect(a.problems).toEqual([]);
    const g = a.chosen?.grid as Grid;
    // White is the snowman's body: the most beads of any color.
    expect(count(g, "d")).toBeGreaterThan(beadsOf(g) / 2);
    expect(new Set(g.rows.join("").replaceAll(".", ""))).toEqual(new Set(["a", "d", "j", "n"]));
  });

  test("② the donut's hole is background although it does not touch the edge (no connectivity required)", () => {
    const a = assessImage(donut(), curveRowByKey("p2"));
    expect(a.problems).toEqual([]);
    const g = a.chosen?.grid as Grid;
    const [cx, cy] = [Math.floor(g.width / 2), Math.floor(g.height / 2)];
    for (const [x, y] of [
      [cx, cy],
      [cx - 1, cy],
      [cx, cy - 1],
      [cx - 1, cy - 1],
    ] as const)
      expect(g.rows[y]?.[x], `cell ${x},${y}`).toBe(".");
    // The hole is enclosed by beads: walking from it over empty cells never reaches the grid's border.
    const seen = new Set<string>();
    const stack: [number, number][] = [[cx, cy]];
    let escapes = false;
    while (stack.length > 0) {
      const [x, y] = stack.pop() as [number, number];
      if (x < 0 || y < 0 || x >= g.width || y >= g.height) {
        escapes = true;
        continue;
      }
      if (seen.has(`${x},${y}`) || g.rows[y]?.[x] !== ".") continue;
      seen.add(`${x},${y}`);
      stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
    }
    expect(escapes).toBe(false);
    expect(seen.size).toBeGreaterThan(0);
  });

  test("③ palette colors within ΔE 20 of the background are left out; the near-background subject maps elsewhere", () => {
    // Without the exclusion the pink-purple would map to purple (w), which is ΔE < 20 from magenta.
    const lab = rgbToLab(...PINK_PURPLE);
    const nearest = PALETTE_LAB.reduce(
      (best, p, i) => (deltaE2000(lab, p) < deltaE2000(lab, PALETTE_LAB[best] as typeof p) ? i : best),
      0,
    );
    expect(PALETTE[nearest]?.key).toBe("w");
    expect(deltaE2000(lab, rgbToLab(...MAGENTA))).toBeGreaterThan(12);

    const a = assessImage(nearBackground(), curveRowByKey("p1"));
    expect(a.excluded).toEqual(["w"]);
    expect(a.problems).toEqual([]);
    const g = a.chosen?.grid as Grid;
    expect(count(g, "w")).toBe(0);
    // The pink-purple area stays a bead area (pink), framed by dark green with a yellow heart.
    expect(count(g, "l")).toBeGreaterThan(count(g, "r") / 2);
    expect(new Set(g.rows.join(""))).toEqual(new Set(["r", "l", "o"]));
  });
});

describe("grid by curve row", () => {
  test("every side in the row's range is tried; the chosen one is in range and nearest the bead center (ties to smaller)", () => {
    // p2 64–80 beads → 8–17 (⌈√64⌉, ⌈√(80 ÷ 0.3)⌉); p3 72–96 → 9–18.
    const span = (min: number, max: number) => Array.from({ length: max - min + 1 }, (_, i) => min + i);
    const expectedSides: Record<string, number[]> = { p2: span(8, 17), p3: span(9, 18) };
    for (const key of ["p2", "p3"]) {
      const row = curveRowByKey(key);
      const a = assessImage(snowman(), row);
      const beads = rowBeads(row);
      const center2 = beads.min + beads.max;
      const inRange = a.sizes.filter((s) => s.in_range);
      expect(inRange.length).toBeGreaterThan(0);
      const best = inRange.reduce((b, s) =>
        Math.abs(2 * (s.beads as number) - center2) < Math.abs(2 * (b.beads as number) - center2) ? s : b,
      );
      expect(a.chosen?.side).toBe(best.side);
      expect(a.sizes.map((s) => s.side)).toEqual(expectedSides[key]);
    }
    // A taller-than-wide subject keeps its long side vertical.
    const a = assessImage(snowman(), curveRowByKey("p3"));
    expect(a.chosen?.grid.height).toBe(a.chosen?.side);
    expect(a.chosen?.grid.width).toBeLessThan(a.chosen?.grid.height as number);
  });

  test("each row's long side range comes from its bead span: p7 (138–170 beads) tries 12–24, c3 (232–276) 16–24", () => {
    const colors: Rgb[] = [
      [224, 51, 46],
      [47, 111, 214],
      [249, 210, 43],
      [60, 170, 74],
      [138, 76, 196],
    ];
    const casual = assessImage(sectors(colors), curveRowByKey("p7"));
    expect(casual.sizes.map((s) => s.side)).toEqual([12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24]);
    expect(casual.problems).toEqual([]);
    expect(new Set(casual.chosen?.grid.rows.join("").replaceAll(".", "")).size).toBe(5);
    const challenge = assessImage(sectors([...colors, [31, 107, 58], [242, 123, 166]]), curveRowByKey("c3"));
    expect(challenge.sizes.map((s) => s.side)).toEqual([16, 17, 18, 19, 20, 21, 22, 23, 24]);
    expect(challenge.problems).toEqual([]);
  });

  test("no long side with beads in range: rejected, listing each side's bead count", () => {
    // A long thin bar: the short side stays at 4 cells, so 16–24 × 4 beads never reach 232.
    const bar = paint(512, MAGENTA, [rect(32, 236, 480, 276, [224, 51, 46])]);
    const a = assessImage(bar, curveRowByKey("c3"));
    expect(a.chosen).toBeNull();
    expect(a.problems).toEqual([
      expect.stringMatching(/^珠子数：没有任何长边让珠子数落在 232–276（长边→珠子数：16→\d+、/),
    ]);
  });
});

describe("color merging (nearest color difference)", () => {
  test("① colors with fewer beads than the minimum seats merge into the nearest kept color, fewest first", () => {
    // Red 10, maroon 2, orange 3, blue 10: orange (3) is not first — maroon (2) is, into its nearest (red).
    const g = grid(["jjjjjjjjjj", "kknnnuuuuu", "uuuuu....."]);
    const merged = mergeColors(g, 4, 6);
    expect(merged.merges.map((m) => [m.from, m.into, m.beads, m.reason])).toEqual([
      ["k", "j", 2, "FEW_BEADS"],
      ["n", "j", 3, "FEW_BEADS"],
    ]);
    expect(merged.merges[0]?.delta).toBeCloseTo(paletteDistance(10, 9), 2);
    expect(merged.grid.rows).toEqual(["jjjjjjjjjj", "jjjjjuuuuu", "uuuuu....."]);
  });

  test("② over the color limit the nearest pair merges, fewer beads into more", () => {
    const g = grid(["aaaaaabbbbb", "jjjjjjjjkkk", "kkkkk......"]);
    // Pairs: black–charcoal is nearest; charcoal (5) has fewer beads than black (6).
    const merged = mergeColors(g, 1, 3);
    expect(merged.merges.map((m) => [m.from, m.into, m.reason])).toEqual([["b", "a", "TOO_MANY_COLORS"]]);
    expect(new Set(merged.grid.rows.join("").replaceAll(".", ""))).toEqual(new Set(["a", "j", "k"]));
    expect(beadsOf(merged.grid)).toBe(beadsOf(g));
  });

  test("a single color is never merged away", () => {
    expect(mergeColors(grid(["jj.."]), 8, 3).merges).toEqual([]);
  });
});

describe("admission against the curve row", () => {
  const row = curveRowByKey("p1");

  test("each condition is reported with its rule and the actual value", () => {
    // p1: 52–72 beads, 3 colors, 4–8 seats, 10–12 cars.
    const ok = grid(["aaaaaaaaaaaaaaaaaaaa", "jjjjjjjjjjjjjjjjjjjj", "uuuuuuuuuuuuuuuuuuuu"]);
    expect(admissionChecks(ok, row).map((c) => [c.title, c.ok])).toEqual([
      ["珠子数", true],
      ["颜色数", true],
      ["每色珠子数", true],
      ["可派生", true],
      ["能出豆", true],
    ]);
    const few = admissionChecks(grid(["aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "jjjjjjjjjjjjjjjjjjjjjjjjjjjjjj"]), row);
    expect(few.find((c) => c.id === "COLORS")).toMatchObject({ ok: false, actual: "2（颜色太少）", expected: "3" });
    const sparse = admissionChecks(
      grid(["aaaaaaaaaaaaaaaaaaaaaaaaaaa", "jjjjjjjjjjjjjjjjjjjjjjjjjjj", "uuu........................"]),
      row,
    );
    expect(sparse.find((c) => c.id === "COLOR_BEADS")).toMatchObject({ ok: false, actual: "最少 3" });
    expect(admissionChecks(grid(["...", "..."]), row).find((c) => c.id === "EXIT")?.ok).toBe(false);
  });

  test("derivable needs a car count in the row's range that splits every color within the seat range", () => {
    // Challenge seats 8–12: 13 beads split into neither 1 car (≤ 12) nor 2 (≥ 16).
    expect(feasibleCars([13], { min: 8, max: 12 }, { min: 1, max: 30 })).toMatchObject({
      cars: null,
      perColor: [{ min: 2, max: 1 }],
    });
    // Two colors of 24 and 40 beads, seats 4–8: 3+5 = 8 to 6+10 = 16 cars, intersected with the row's 10–12.
    expect(feasibleCars([24, 40], { min: 4, max: 8 }, { min: 10, max: 12 })).toEqual({
      cars: { min: 10, max: 12 },
      perColor: [
        { min: 3, max: 6 },
        { min: 5, max: 10 },
      ],
      total: { min: 8, max: 16 },
    });
    expect(feasibleCars([24, 40], { min: 4, max: 8 }, { min: 17, max: 20 }).cars).toBeNull();
    const checks = admissionChecks(grid(["aaaaaaaaaaaaa", "jjjjjjjjjjjj."]), curveRowByKey("c3"));
    expect(checks.find((c) => c.id === "DERIVABLE")).toMatchObject({
      ok: false,
      actual: "a 色 13 颗拆不成座位 8–12 的车",
    });
    expect(() => feasibleCars([0], { min: 4, max: 8 }, { min: 1, max: 2 })).toThrow(RangeError);
  });
});

describe("rejections and determinism", () => {
  test("a background that is not one flat color is refused at step 1", () => {
    const a = assessImage(gradient(), curveRowByKey("p1"));
    expect(a.problems).toEqual([expect.stringMatching(/^背景不是纯色：边缘与主导色同色的比例 [\d.]+%，至少 70%$/)]);
    expect(a.sizes).toEqual([]);
  });

  test("a subject under 4% of the picture is refused at step 2", () => {
    const a = assessImage(tiny(), curveRowByKey("p1"));
    expect(a.problems).toEqual([expect.stringMatching(/^主体太小：占画面 [\d.]+%，至少 4%$/)]);
  });

  test("an unreadable file is a reason, not a throw", () => {
    expect(assessImage(Uint8Array.of(1, 2, 3), curveRowByKey("p1")).problems).toEqual([
      expect.stringMatching(/^图片无法读取（PNG_SIGNATURE）/),
    ]);
  });

  test("a transparent background: transparent pixels are background and no palette color is left out", () => {
    const size = 128;
    const data = new Uint8Array(size * size * 4);
    for (let y = 32; y < 96; y++)
      for (let x = 32; x < 96; x++) data.set(x < 64 ? [224, 51, 46, 255] : [47, 111, 214, 255], (y * size + x) * 4);
    for (let y = 80; y < 96; y++) for (let x = 32; x < 96; x++) data.set([249, 210, 43, 255], (y * size + x) * 4);
    const a = assessImage(encodePng({ width: size, height: size, data }), curveRowByKey("p1"));
    expect(a.background).toEqual({ kind: "TRANSPARENT", hex: null, purity: 1 });
    expect(a.excluded).toEqual([]);
    expect(a.problems).toEqual([]);
  });

  test("the same bytes and row give the same assessment", () => {
    const bytes = donut();
    expect(assessImage(bytes, curveRowByKey("p2"))).toEqual(assessImage(Uint8Array.from(bytes), curveRowByKey("p2")));
  });

  test("the pick: admitted candidates only, beads nearest the row's center, ties to the earlier one", () => {
    const row = curveRowByKey("p2");
    const [snow, dough, bad] = [assessImage(snowman(), row), assessImage(donut(), row), assessImage(gradient(), row)];
    // p2 center is 72: the donut (68) beats the snowman (66).
    expect(beadsOf(snow.chosen?.grid as Grid)).toBe(66);
    expect(beadsOf(dough.chosen?.grid as Grid)).toBe(68);
    expect(chooseCandidate([snow, dough], row)).toBe(1);
    expect(chooseCandidate([dough, dough], row)).toBe(0);
    expect(chooseCandidate([bad, snow], row)).toBe(1);
    expect(chooseCandidate([bad], row)).toBeNull();
  });

  test("the prompt asks for a centered subject with margins on flat magenta, at most the row's colors", () => {
    const prompt = artPrompt("a red apple", "cute, rounded", curveRowByKey("p8"));
    expect(prompt).toContain("a red apple, cute, rounded. Flat 2D icon illustration of a single subject, centered");
    expect(prompt).toContain("clear empty margin on all sides");
    expect(prompt).toContain("plain solid magenta (#FF00FF) background");
    expect(prompt).toContain("at most 6 distinct colors");
    expect(artPrompt("a fish", undefined, curveRowByKey("p1"))).toMatch(/^a fish\. Flat/);
  });
});
