// 加工（B2-0005 §4.3，R64）：工序的不变量——不改尺寸与空格、颜色数不超上限、补线只补孤立断口、拆块只动碰两条边的
// 最大块、分块换色只动贴边碎块、同种子同结果；工艺与变体：确定的工艺换种子结果相同、重复网格标出、改动过多不准入。
import { describe, expect, test } from "vitest";
import {
  artSizeByKey,
  assessPicture,
  CHANGED_SHARE_MAX,
  closeLines,
  frameBorder,
  type Grid,
  groundBand,
  isBackground,
  keyDistance,
  LINE,
  labelRegions,
  lightness,
  lineArt,
  loopFocus,
  makeJudge,
  PROCESS_CRAFTS,
  type ProcessFocus,
  sameFamily,
  scatterPatches,
  shadeRegions,
  splitLarge,
  stripePattern,
  variantSeed,
} from "../../src/server/index.ts";
import { openRows, pictureLocks } from "../../src/shared/index.ts";
import { SplitMix64 } from "../../src/shared/random.ts";
import { Geometry } from "../../src/shared/rules/board.ts";

const grid = (rows: string[]): Grid => ({ width: rows[0]?.length ?? 0, height: rows.length, rows });
const S24 = artSizeByKey("s24x28");
const S17 = artSizeByKey("s17x18");
const rng = () => new SplitMix64(7n);
const colors = (g: Grid) => new Set(g.rows.join("").replaceAll(".", ""));
const diff = (a: Grid, b: Grid) => {
  const out: [number, number][] = [];
  for (let y = 0; y < a.height; y++)
    for (let x = 0; x < a.width; x++) if (a.rows[y]?.[x] !== b.rows[y]?.[x]) out.push([x, y]);
  return out;
};

describe("close_lines: only isolated gaps of a broken line", () => {
  test("a one-cell gap in a horizontal line is filled with the line color", () => {
    const g = grid(["aaaaaaa", "lllalll", "aaaaaaa"]);
    const out = closeLines.apply({ grid: g, size: S24 }, { rng: rng() });
    expect(out.grid.rows).toEqual(["aaaaaaa", "lllllll", "aaaaaaa"]);
    expect(out.changed).toBe(1);
  });

  test("a gap in a vertical line is filled too", () => {
    const g = grid(["ala", "ala", "aaa", "ala", "ala"]);
    expect(closeLines.apply({ grid: g, size: S24 }, { rng: rng() }).grid.rows[2]).toBe("ala");
  });

  test("the row between two parallel lines is not a gap", () => {
    const g = grid(["aaaaa", "lllll", "aaaaa", "lllll", "aaaaa"]);
    expect(closeLines.apply({ grid: g, size: S24 }, { rng: rng() }).changed).toBe(0);
  });

  test("a highlight inside one pupil (the same block around) is kept", () => {
    const g = grid(["aaaaa", "allla", "alfla", "allla", "aaaaa"]);
    expect(closeLines.apply({ grid: g, size: S24 }, { rng: rng() }).changed).toBe(0);
  });

  test("a diagonal step gets one corner cell so the line is 4-connected", () => {
    const g = grid(["laaa", "alaa", "aala"]);
    const out = closeLines.apply({ grid: g, size: S24 }, { rng: rng() });
    // 背景也斜着断开，但只接线（两块加起来小的那条），补在自身块小的拐角（左下这片背景）。
    expect(diff(g, out.grid)).toEqual([
      [0, 1],
      [1, 2],
    ]);
  });

  test("empty cells are never painted", () => {
    const g = grid(["....", "l.ll", "...."]);
    expect(closeLines.apply({ grid: g, size: S17 }, { rng: rng() }).changed).toBe(0);
  });
});

/** 24×28：中间一块红蓝主体，其余是大片黄色背景 o（调色板里有近色：奶油 e、桃 f、黄绿 p）。 */
const scene = (): Grid => {
  const rows: string[] = [];
  for (let y = 0; y < 28; y++) {
    let row = "";
    for (let x = 0; x < 24; x++) row += x >= 9 && x < 15 && y >= 10 && y < 18 ? (y < 14 ? "l" : "J") : "x";
    rows.push(row);
  }
  return grid(rows);
};

describe("split_large: the big edge-touching block becomes 2–3 near colors", () => {
  test("only the background block changes, into near colors kept apart from its neighbours", () => {
    const g = scene();
    const out = splitLarge.apply({ grid: g, size: S24 }, { rng: rng() });
    expect(out.changed).toBeGreaterThan(0);
    for (const [x, y] of diff(g, out.grid)) expect(g.rows[y]?.[x]).toBe("x");
    const added = [...colors(out.grid)].filter((c) => !colors(g).has(c));
    expect(added.length).toBeGreaterThanOrEqual(1);
    expect(added.length).toBeLessThanOrEqual(2);
    for (const c of added) {
      expect(keyDistance("x", c)).toBeGreaterThanOrEqual(8);
      expect(keyDistance("x", c)).toBeLessThanOrEqual(25);
      expect(Math.abs(lightness("x") - lightness(c))).toBeLessThanOrEqual(10);
      for (const n of ["l", "J", ...added.filter((k) => k !== c)]) expect(keyDistance(n, c)).toBeGreaterThanOrEqual(15);
    }
    // 每份至少占全部珠子的 4%。
    const beads = 24 * 28;
    for (const c of added)
      expect(
        out.grid.rows
          .join("")
          .split("")
          .filter((k: string) => k === c).length,
      ).toBeGreaterThanOrEqual(0.04 * beads);
  });

  test("the same seed splits the same way; another seed may differ", () => {
    const g = scene();
    expect(splitLarge.apply({ grid: g, size: S24 }, { rng: new SplitMix64(1n) })).toEqual(
      splitLarge.apply({ grid: g, size: S24 }, { rng: new SplitMix64(1n) }),
    );
    const outcomes = new Set(
      [1n, 2n, 3n, 4n, 5n, 6n].map((s) =>
        splitLarge.apply({ grid: g, size: S24 }, { rng: new SplitMix64(s) }).grid.rows.join("/"),
      ),
    );
    expect(outcomes.size).toBeGreaterThan(1);
  });

  test("no block over 10% touching an edge: nothing changes", () => {
    // 8×8 由 16 个 2×2 色块拼成，每块只占 6.25%。
    const g = grid(
      Array.from({ length: 8 }, (_, y) =>
        Array.from({ length: 8 }, (_, x) => "lBJx"[(Math.floor(x / 2) + Math.floor(y / 2)) % 4]).join(""),
      ),
    );
    expect(splitLarge.apply({ grid: g, size: { ...S24, colors: { min: 2, max: 16 } } }, { rng: rng() })).toMatchObject({
      changed: 0,
      note: "没有可拆的大块",
    });
  });

  test("the color cap holds: at the upper limit only colors already used can be taken", () => {
    const g = scene();
    const capped = { ...S24, colors: { min: 2, max: 3 } };
    const out = splitLarge.apply({ grid: g, size: capped }, { rng: rng() });
    expect(out.changed).toBe(0);
    expect(out.note).toBe("没有合适的相近色");
    expect(colors(out.grid).size).toBeLessThanOrEqual(3);
  });
});

describe("shade_regions: big solid blocks get a darker back side, light from the top left", () => {
  test("a part of the subject gets a form shadow along its lower-right outline, in the same color family", () => {
    // 20×20 黑底（黑色没有更暗的近色，不动），中间 10×10 红块。
    const g = grid(
      Array.from({ length: 20 }, (_, y) =>
        Array.from({ length: 20 }, (_, x) => (x >= 5 && x < 15 && y >= 5 && y < 15 ? "l" : "a")).join(""),
      ),
    );
    const out = shadeRegions.apply({ grid: g, size: { ...S24, colors: { min: 2, max: 8 } } }, { rng: rng() });
    const changed = diff(g, out.grid);
    expect(changed.length).toBeGreaterThan(0);
    expect(changed.length).toBeLessThanOrEqual(50);
    for (const [x, y] of changed) {
      expect(g.rows[y]?.[x]).toBe("l");
      // 背光面贴着右边或下边的轮廓（宽度不超过 5 格）。
      expect(x >= 10 || y >= 10).toBe(true);
    }
    const dark = out.grid.rows[14]?.[14] as string;
    expect(lightness(dark)).toBeLessThan(lightness("l"));
    expect(sameFamily("l", dark, 35)).toBe(true);
    expect(out.grid.rows[5]?.[5]).toBe("l");
  });

  test("the background gets the subject's cast shadow, on the side away from the light", () => {
    const g = scene();
    const out = shadeRegions.apply({ grid: g, size: S24 }, { rng: rng() });
    expect(out.changed).toBeGreaterThan(0);
    const changed = diff(g, out.grid);
    // 背景 o 是唯一的大块（主体两半各占 3.6%，不到下限）。
    for (const [x, y] of changed) expect(g.rows[y]?.[x]).toBe("x");
    const added = [...colors(out.grid)].filter((c) => !colors(g).has(c));
    expect(added).toHaveLength(1);
    const dark = added[0] as string;
    expect(keyDistance("x", dark)).toBeGreaterThanOrEqual(8);
    expect(keyDistance("x", dark)).toBeLessThanOrEqual(25);
    expect(lightness(dark)).toBeLessThan(lightness("x"));
    // 背光面离左上更远：改动格的 x + y 平均值大于没改的背景格。
    const mean = (cells: [number, number][]) => cells.reduce((sum, [x, y]) => sum + x + y, 0) / cells.length;
    const kept: [number, number][] = [];
    for (let y = 0; y < g.height; y++)
      for (let x = 0; x < g.width; x++) if (out.grid.rows[y]?.[x] === "x") kept.push([x, y]);
    expect(mean(changed)).toBeGreaterThan(mean(kept));
  });

  test("deterministic; thin lines and small blocks are left alone", () => {
    const g = scene();
    expect(shadeRegions.apply({ grid: g, size: S24 }, { rng: new SplitMix64(1n) })).toEqual(
      shadeRegions.apply({ grid: g, size: S24 }, { rng: new SplitMix64(9n) }),
    );
    // 每行一色的横条：每块都细（没有四邻同块的格占到 40%），不分明暗。
    const stripes = grid(Array.from({ length: 12 }, (_, y) => "lx"[y % 2]?.repeat(12) as string));
    expect(shadeRegions.apply({ grid: stripes, size: S24 }, { rng: rng() }).changed).toBe(0);
  });

  test("the color cap holds: no new color at the upper limit", () => {
    const capped = { ...S24, colors: { min: 2, max: 3 } };
    const out = shadeRegions.apply({ grid: scene(), size: capped }, { rng: rng() });
    expect(colors(out.grid).size).toBeLessThanOrEqual(3);
  });
});

describe("same color family", () => {
  test("neutrals pair with neutrals; colors pair within a hue angle", () => {
    expect(sameFamily("f", "d", 35)).toBe(true);
    expect(sameFamily("f", "r", 35)).toBe(false);
    expect(sameFamily("l", "g", 35)).toBe(true);
    expect(sameFamily("l", "J", 35)).toBe(false);
  });
});

describe("ground_band: the background's bottom strip becomes a darker ground", () => {
  test("only the bottom strip of the edge-touching background changes, and the rest no longer reaches the bottom", () => {
    const g = scene();
    const out = groundBand.apply({ grid: g, size: S24 }, { rng: rng() });
    expect(out.changed).toBeGreaterThan(0);
    const changed = diff(g, out.grid);
    const top = Math.min(...changed.map(([, y]) => y));
    expect(top).toBeGreaterThanOrEqual(28 - Math.round(28 * 0.3));
    for (const [x, y] of changed) expect(g.rows[y]?.[x]).toBe("x");
    // 地面以下（含）不再有背景原色，背景其余部分够不到底边。
    for (let y = top; y < 28; y++) expect(out.grid.rows[y]).not.toContain("x");
    const ground = out.grid.rows[27]?.[0] as string;
    expect(lightness(ground)).toBeLessThan(lightness("x"));
    expect(sameFamily("x", ground, 40)).toBe(true);
    expect(groundBand.apply({ grid: g, size: S24 }, { rng: new SplitMix64(99n) })).toEqual(out);
  });

  test("no near darker color under the color cap: nothing changes", () => {
    const out = groundBand.apply({ grid: scene(), size: { ...S24, colors: { min: 2, max: 3 } } }, { rng: rng() });
    expect(out.changed).toBe(0);
  });
});

/** 背景 o 里一个主体：j 身体里有 q 斑点与最深的 a 眼睛（q、a 都不碰背景）。 */
const decorated = (): Grid => {
  const base = scene();
  const rows = base.rows.map((row, y) =>
    [...row]
      .map((c, x) => (y >= 11 && y < 13 && x >= 10 && x < 12 ? "B" : y >= 11 && y < 13 && x >= 12 && x < 14 ? "a" : c))
      .join(""),
  );
  return grid(rows);
};
/** 只有这些行的落点。 */
const rowsFocus = (g: Grid, from: number, to: number, band = 1): ProcessFocus => {
  const cells = new Uint8Array(g.width * g.height);
  for (let y = from; y < to; y++) for (let x = 0; x < g.width; x++) cells[y * g.width + x] = 1;
  return { band, cells };
};
const near = (p: number, g: Grid, c: string) => {
  const x = p % g.width;
  return [x > 0 ? p - 1 : -1, x < g.width - 1 ? p + 1 : -1, p - g.width, p + g.width].some(
    (q) => q >= 0 && q < g.width * g.height && g.rows.join("")[q] === c,
  );
};

describe("background patterns (R65): frame, stripes and patches only on the background", () => {
  test("background = touches 2+ canvas edges with a real share of the border; the subject is not", () => {
    const g = scene();
    const r = labelRegions(g);
    expect(r.blocks.filter((b) => isBackground(b, g)).map((b) => b.color)).toEqual(["x"]);
  });

  test("frame_border: rings along the canvas edge, only on background cells, in a color the picture already has", () => {
    const g = decorated();
    const out = frameBorder.apply({ grid: g, size: S24 }, { rng: rng() });
    expect(out.changed).toBeGreaterThan(0);
    for (const [x, y] of diff(g, out.grid)) {
      expect(g.rows[y]?.[x]).toBe("x");
      expect(Math.min(x, y, g.width - 1 - x, g.height - 1 - y)).toBeLessThan(4);
    }
    expect(colors(out.grid)).toEqual(colors(g));
    // 不用最深的颜色（描边），也不用背景邻块的颜色（否则和主体连成一块）。
    const used = new Set(diff(g, out.grid).map(([x, y]) => out.grid.rows[y]?.[x]));
    for (const c of ["a", "l", "J"]) expect(used.has(c)).toBe(false);
    // 只有背景邻块的颜色可选：不动。
    expect(frameBorder.apply({ grid: scene(), size: S24 }, { rng: rng() }).changed).toBe(0);
  });

  test("stripe_pattern: diagonal stripes on the background only, inside the focus when one is given", () => {
    const g = scene();
    const out = stripePattern.apply({ grid: g, size: S24 }, { rng: rng() });
    expect(out.changed).toBeGreaterThan(0);
    for (const [x, y] of diff(g, out.grid)) expect(g.rows[y]?.[x]).toBe("x");
    // 斜条：每一行都有条纹格（穿过每一行）。
    const rows = new Set(diff(g, out.grid).map(([, y]) => y));
    expect(rows.size).toBe(28);
    const focused = stripePattern.apply({ grid: g, size: S24, focus: rowsFocus(g, 20, 28) }, { rng: rng() });
    expect(focused.changed).toBeGreaterThan(0);
    for (const [, y] of diff(g, focused.grid)) expect(y).toBeGreaterThanOrEqual(20);
  });

  test("scatter_patches: small patches of 2+ beads on the background, never next to a same-colored block", () => {
    const g = scene();
    const out = scatterPatches.apply({ grid: g, size: S24 }, { rng: rng() });
    expect(out.changed).toBeGreaterThan(0);
    const changed = diff(g, out.grid);
    for (const [x, y] of changed) {
      expect(g.rows[y]?.[x]).toBe("x");
      const c = out.grid.rows[y]?.[x] as string;
      // 斑块格不挨着主体里同色的格。
      expect(near(y * g.width + x, g, c)).toBe(false);
    }
    // 不造孤点：每个斑块格至少有一个同色邻格。
    for (const [x, y] of changed) expect(near(y * g.width + x, out.grid, out.grid.rows[y]?.[x] as string)).toBe(true);
    const focused = scatterPatches.apply({ grid: g, size: S24, focus: rowsFocus(g, 0, 6) }, { rng: rng() });
    for (const [, y] of diff(g, focused.grid)) expect(y).toBeLessThan(6);
  });

  test("no background (the big block touches no edge): patches and stripes leave the picture alone", () => {
    // 一圈两色交替的边，中间一大块 o：没有块算背景。
    const rows = Array.from({ length: 28 }, (_, y) =>
      Array.from({ length: 24 }, (_, x) =>
        x === 0 || y === 0 || x === 23 || y === 27 ? ((x + y) % 2 === 0 ? "l" : "J") : "x",
      ).join(""),
    );
    const g = grid(rows);
    expect(scatterPatches.apply({ grid: g, size: S24 }, { rng: rng() }).changed).toBe(0);
    expect(stripePattern.apply({ grid: g, size: S24 }, { rng: rng() }).changed).toBe(0);
    expect(frameBorder.apply({ grid: g, size: S24 }, { rng: rng() }).changed).toBe(0);
  });
});

/** 天空 t 里一个主体：上半 o、下半 j（不同色系），黑色 a 画眼睛和嘴；底部几行是天空。 */
const creature = (top = "x", bottom = "l"): Grid =>
  grid(
    Array.from({ length: 16 }, (_, y) =>
      Array.from({ length: 14 }, (_, x) => {
        if (y < 2 || y > 12 || x < 3 || x > 10) return "G";
        if ((y === 4 && (x === 5 || x === 8)) || (y === 9 && x >= 5 && x <= 8)) return "a";
        return y <= 6 ? top : bottom;
      }).join(""),
    ),
  );
const locked = (g: Grid) => pictureLocks(new Geometry(g.width, g.height, g.rows)).locked;

describe("line_art (R67): one dark line color outlines the subject and its parts, so the parts become locks", () => {
  test("the subject gets a closed outline and a line between its parts; the picture locks more", () => {
    const before = creature();
    expect(sameFamily("x", "l", LINE.family)).toBe(false);
    const out = lineArt.apply({ grid: before, size: S17 }, { rng: rng() });
    const changed = diff(before, out.grid);
    expect(changed.length).toBe(out.changed);
    expect(out.changed).toBeGreaterThan(0);
    // 只涂线色、不碰开局区。
    for (const [x, y] of changed) {
      expect(out.grid.rows[y]?.[x]).toBe("a");
      expect(y).toBeLessThan(before.height - openRows(before.height));
    }
    expect(locked(out.grid)).toBeGreaterThan(locked(before));
    // 上下两部件之间整行是线色：o 与 j 不再相邻。
    const rows = out.grid.rows;
    for (let y = 0; y + 1 < rows.length; y++)
      for (let x = 0; x < 14; x++) expect([rows[y]?.[x], rows[y + 1]?.[x]].sort().join("")).not.toBe("lx");
  });

  test("parts in one color family (shading of one thing) get no line between them", () => {
    const before = creature("x", "w");
    expect(sameFamily("x", "w", LINE.family)).toBe(true);
    const out = lineArt.apply({ grid: before, size: S17 }, { rng: rng() });
    const inside = diff(before, out.grid).filter(([x, y]) => x > 3 && x < 10 && y > 2 && y < 12);
    expect(inside).toEqual([]);
  });

  test("no dark color to draw with (a light picture): nothing changes", () => {
    const light = grid(creature().rows.map((r) => r.replaceAll("a", "w")));
    expect(lineArt.apply({ grid: light, size: S17 }, { rng: rng() })).toMatchObject({ grid: light, changed: 0 });
  });

  test("no color is painted down below one car (or its own count); empty cells stay empty", () => {
    const before = grid(creature().rows.map((r, y) => (y === 0 ? `..${r.slice(2)}` : r)));
    const count = (g: Grid, c: string) => [...g.rows.join("")].filter((k) => k === c).length;
    // 内线涂在较大的下半部件 j 一侧；一车座位上限设成比 j 少 1 格：只能从 j 身上涂掉 1 格。
    const size = { ...S17, smax: count(before, "l") - 1 };
    const out = lineArt.apply({ grid: before, size }, { rng: rng() });
    expect(count(out.grid, "l")).toBe(size.smax);
    for (const c of colors(before))
      expect(count(out.grid, c)).toBeGreaterThanOrEqual(Math.min(count(before, c), size.smax));
    for (const [x, y] of diff(before, out.grid)) expect(before.rows[y]?.[x]).not.toBe(".");
  });
});

describe("the loop's focus (R65): the band with the largest choice gap", () => {
  test("a flat picture misses every band; the focus is a band of whole rows of the right size", () => {
    const g = grid(Array.from({ length: 28 }, () => "x".repeat(24)));
    const picture = assessPicture(g, S24, 1);
    const focus = loopFocus(g, picture);
    expect(focus).not.toBeNull();
    const f = focus as ProcessFocus;
    const rows = new Set<number>();
    f.cells.forEach((v, p) => {
      if (v === 1) rows.add(Math.floor(p / 24));
    });
    // 铺满的画每层是一行：落点是整行，约占五分之一。
    for (const y of rows) for (let x = 0; x < 24; x++) expect(f.cells[y * 24 + x]).toBe(1);
    expect(Math.abs(rows.size - 28 / 5)).toBeLessThanOrEqual(1);
    // 差得最多的那段：它的越界不小于任何一段。
    const gaps = Object.entries(picture.gaps)
      .filter(([k]) => k.startsWith("choice_"))
      .map(([, v]) => v as number);
    expect(picture.gaps[`choice_${f.band + 1}` as "choice_1"]).toBe(Math.max(...gaps));
  });

  test("no choice gap (the light profile has no band floors): no focus", () => {
    const g = grid(Array.from({ length: 18 }, () => "x".repeat(17)));
    expect(loopFocus(g, assessPicture(g, S17, 1))).toBeNull();
  });
});

describe("crafts, variants and the fixed steps", () => {
  const NO_LOOP = { steps: 0, candidates: 1, keep: 1 };
  const run = (key: string, g: Grid, seed: bigint) =>
    PROCESS_CRAFTS.get(key)(
      { grid: g, size: S24, seed: seed.toString(), loop: NO_LOOP },
      { judge: makeJudge(g, S24, 1, () => 1) },
    );

  test("base runs no step and hands over the grid unchanged", () => {
    const g = scene();
    const out = run("base", g, 1n);
    expect(out.states).toHaveLength(1);
    expect(out.states[0]?.grid).toEqual(g);
    expect(out.states[0]?.steps).toEqual([]);
  });

  test("a craft without a random fixed step gives the same result for any seed; meta.variable says so", () => {
    const g = scene();
    for (const craft of PROCESS_CRAFTS.entries) {
      if (craft.meta.variable) continue;
      expect(run(craft.key, g, 1n), craft.key).toEqual(run(craft.key, g, 99n));
    }
    expect(PROCESS_CRAFTS.entries.some((c) => c.meta.variable)).toBe(true);
  });

  test("variant seeds are stable and distinct across image, craft and variant", () => {
    expect(variantSeed(5, 0, "split", 1)).toBe(variantSeed(5, 0, "split", 1));
    const seeds = new Set([
      variantSeed(5, 0, "split", 1),
      variantSeed(5, 0, "split", 2),
      variantSeed(5, 1, "split", 1),
      variantSeed(5, 0, "shade", 1),
      variantSeed(6, 0, "split", 1),
    ]);
    expect(seeds.size).toBe(5);
  });

  test("the fixed steps are recorded in order and keep the grid size", () => {
    const out = run("split", scene(), 3n);
    const state = out.states[0];
    expect(state?.steps.map((s) => s.key)).toEqual(["close_lines", "split_large"]);
    expect([state?.grid.width, state?.grid.height]).toEqual([24, 28]);
  });

  test("the changed-share cap is a share of beads", () => {
    expect(CHANGED_SHARE_MAX).toBeGreaterThan(0);
    expect(CHANGED_SHARE_MAX).toBeLessThan(1);
  });
});
