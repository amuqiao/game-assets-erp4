// 出画链路「程序生图」（B2-0016 §5、§7）：同种子同图；加候选数不改前面的候选；尺寸、调色板、铺满；准入的颜色数等于旋钮；
// 描边后异色不相接；对称；分区的块连通；Job 落件数等于 count，属性与报告完整，都不准入即失败。不断言旋钮默认值与读数数值。
import { REPORT_MEDIA_TYPE, ReportDocumentSchema } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import { assessBackdrop, validateBackdropContent } from "../../src/server/art/backdrop.ts";
import { BACKDROP_THEMES, generateBackdrop } from "../../src/server/art/procedural/backdrop.ts";
import { backdropProcedural } from "../../src/server/art/procedural/backdrop-job.ts";
import {
  generate,
  type Knobs,
  partition,
  proceduralCandidates,
  resolveKnobs,
} from "../../src/server/art/procedural/index.ts";
import { ART_SIZES } from "../../src/server/art/sizes.ts";
import { ArtProceduralParams, artProcedural, PICK_CRAFTS, validateArtworkContent } from "../../src/server/index.ts";
import { PALETTE } from "../../src/shared/core/palette.ts";
import { SplitMix64 } from "../../src/shared/core/random.ts";
import { runLeaf } from "./support/jobs.ts";

const W = 38;
const H = 52;
const params = (extra: Record<string, unknown>) => ArtProceduralParams.parse({ size: "s38x52", ...extra });
const knobs = (extra: Partial<Knobs>): Knobs => ({
  colors: 8,
  regions: 24,
  coupling: -1,
  outline_width: 1,
  weight_sigma: 0.5,
  symmetry: "none",
  ...extra,
});
const cell = (rows: readonly string[], x: number, y: number) => rows[y]?.[x] as string;

describe("procedural generator", () => {
  test("the same knobs and seed give the same grid; another seed gives another", () => {
    const one = generate(W, H, knobs({}), 11n);
    expect(generate(W, H, knobs({}), 11n)).toEqual(one);
    expect(generate(W, H, knobs({}), 12n).grid.rows).not.toEqual(one.grid.rows);
  });

  test("adding candidates leaves the earlier candidates unchanged", () => {
    const few = proceduralCandidates(params({ candidates: 1, count: 1 }), 5);
    const more = proceduralCandidates(params({ candidates: 2, count: 1 }), 5);
    expect(more.slice(0, 1).map((c) => [c.knobs, c.generated.grid])).toEqual(
      few.map((c) => [c.knobs, c.generated.grid]),
    );
  });

  test("fills the preset with palette keys; an admitted candidate has exactly colors colours", () => {
    const keys = new Set(PALETTE.map((p) => p.key));
    const candidates = proceduralCandidates(params({ candidates: 2, count: 1 }), 3);
    for (const c of candidates) {
      expect(c.generated.grid.rows).toHaveLength(H);
      for (const row of c.generated.grid.rows) {
        expect(row).toHaveLength(W);
        for (const key of row) expect(keys.has(key)).toBe(true);
      }
      if (c.problems.length === 0) expect(c.generated.colors).toBe(c.knobs.colors);
    }
    expect(candidates.some((c) => c.problems.length === 0)).toBe(true);
  });

  test("with an outline no two different non-wall colours touch", () => {
    for (const outline_width of [1, 2])
      for (const seed of [1n, 2n, 3n]) {
        const { grid, wall } = generate(W, H, knobs({ outline_width }), seed);
        for (let y = 0; y < H; y++)
          for (let x = 0; x < W; x++) {
            const a = cell(grid.rows, x, y);
            for (const [nx, ny] of [
              [x + 1, y],
              [x, y + 1],
            ] as const) {
              if (nx >= W || ny >= H) continue;
              const b = cell(grid.rows, nx, ny);
              if (a !== wall && b !== wall) expect(a).toBe(b);
            }
          }
      }
  });

  test("mirror symmetry holds left to right, outline included", () => {
    for (const outline_width of [0, 1, 2]) {
      const { grid } = generate(W, H, knobs({ outline_width, symmetry: "mirror" }), 9n);
      for (const row of grid.rows) expect([...row].reverse().join("")).toBe(row);
    }
  });

  test("every seed point grows one connected block", () => {
    const width = 19;
    const points = [0, 100, 500, 987, 300, 640];
    const owner = partition(width, H, points, [1, 3, 0.5, 2, 1, 0.25]);
    points.forEach((start, p) => {
      const seen = new Set([start]);
      const stack = [start];
      while (stack.length > 0) {
        const at = stack.pop() as number;
        const x = at % width;
        for (const n of [x > 0 ? at - 1 : -1, x < width - 1 ? at + 1 : -1, at - width, at + width])
          if (n >= 0 && n < owner.length && owner[n] === p && !seen.has(n)) {
            seen.add(n);
            stack.push(n);
          }
      }
      expect(seen.size).toBe(owner.filter((o) => o === p).length);
    });
    expect(owner.every((o) => o >= 0)).toBe(true);
  });
});

describe("pixel_bus.art_procedural", () => {
  test("produces count artworks from the candidates, with knobs, pick rule and a valid report", async () => {
    const out = await runLeaf(artProcedural, { size: "s38x52", candidates: 2, count: 2, seed: 4, outline_width: 0 });
    expect(out.items).toHaveLength(2);
    for (const item of out.items) {
      expect(item.attributes).toMatchObject({
        source_kind: "procedural",
        size: "s38x52",
        outline_width: 0,
        pick_craft: "admitted",
        pick_craft_version: PICK_CRAFTS.get("admitted").version,
      });
      expect(item.attributes.fidelity).toBeUndefined();
      expect(String(item.attributes.title)).toMatch(/^程序画 #4-\d+$/);
      expect(validateArtworkContent(item.content.bytes, item.attributes)).toEqual([]);
      expect(item.report?.media_type).toBe(REPORT_MEDIA_TYPE);
      const report = JSON.parse(new TextDecoder().decode(item.report?.bytes));
      expect(ReportDocumentSchema.safeParse(report).success).toBe(true);
    }
    expect(artProcedural.paid).toBeUndefined();
  });

  test("missing colors are placed in surviving region cores before thick outlines", () => {
    const p = params({ candidates: 2, count: 1, colors: 16, regions: 16, outline_width: 2, coupling: 3 });
    for (const candidate of proceduralCandidates(p, 1)) {
      expect(candidate.generated.colors).toBe(candidate.knobs.colors);
      expect(candidate.problems).toEqual([]);
    }
  });

  test("count above candidates and seed points below the colour count are rejected", () => {
    expect(ArtProceduralParams.safeParse({ size: "s38x52", candidates: 2, count: 3 }).success).toBe(false);
    expect(ArtProceduralParams.safeParse({ size: "s38x52", colors: 10, regions: 8 }).success).toBe(false);
  });

  test("fails with ARTWORK_NOT_ADMITTED when no candidate is admitted", async () => {
    // 种子点与颜色数相同、粗描边、强聚散：总有颜色被描边吃掉；挑不出时逐个写明。
    const run = () =>
      runLeaf(artProcedural, {
        size: "s38x52",
        candidates: 2,
        count: 1,
        seed: 0,
        colors: 16,
        regions: 16,
        outline_width: 2,
        coupling: 3,
      });
    await expect(run()).rejects.toMatchObject({ code: "PIXEL_BUS_ARTWORK_NOT_ADMITTED" });
  });
});

describe("procedural backdrops", () => {
  test("themes give repeatable full grids inside the color budget with a calm backdrop", () => {
    for (const theme of Object.keys(BACKDROP_THEMES) as (keyof typeof BACKDROP_THEMES)[]) {
      for (const seed of [1n, 7n, 13n]) {
        const g = generateBackdrop(W, H, seed, theme, 10);
        expect(generateBackdrop(W, H, seed, theme, 10)).toEqual(g);
        expect(g.rows).toHaveLength(H);
        expect(g.rows.every((r) => r.length === W)).toBe(true);
        const colors = new Set(g.rows.join(""));
        expect(colors.size).toBeLessThanOrEqual(10);
        expect([...colors].every((c) => PALETTE.some((p) => p.key === c))).toBe(true);
        expect(assessBackdrop(g, 1).hit).toBe(true);
      }
    }
  });

  test("invalid geometry and budgets are refused", () => {
    expect(() => generateBackdrop(0, H, 1n, "clouds", 10)).toThrow(RangeError);
    expect(() => generateBackdrop(W, H, 1n, "clouds", 1)).toThrow(RangeError);
  });
});

test("abstract defaults respect each frame and native odd-width mirroring", () => {
  for (const size of ART_SIZES) {
    for (const seed of [1n, 7n, 13n]) {
      const settings = resolveKnobs({}, new SplitMix64(seed), size);
      expect(settings.colors).toBeGreaterThanOrEqual(size.colors.min);
      expect(settings.colors).toBeLessThanOrEqual(size.colors.max);
      const result = generate(size.width, size.height, { ...settings, symmetry: "mirror", outline_width: 0 }, seed);
      expect(result.grid.rows).toHaveLength(size.height);
      expect(result.grid.rows.every((row) => row.length === size.width && row === [...row].reverse().join(""))).toBe(
        true,
      );
    }
  }
});

test("small-frame theme backgrounds are native full grids within their frame budget", () => {
  for (const size of ART_SIZES)
    for (const theme of Object.keys(BACKDROP_THEMES) as (keyof typeof BACKDROP_THEMES)[]) {
      const budget = Math.min(10, size.colors.max);
      for (const seed of [1n, 7n, 13n]) {
        const grid = generateBackdrop(size.width, size.height, seed, theme, budget);
        expect(grid.rows.length).toBe(size.height);
        expect(grid.rows.every((row) => row.length === size.width && !row.includes("."))).toBe(true);
        expect(new Set(grid.rows.join("")).size).toBeLessThanOrEqual(budget);
        expect(assessBackdrop(grid, 1).hit, size.key + ":" + theme + ":" + seed).toBe(true);
      }
    }
});

test.each(ART_SIZES)("abstract jobs emit $key and reject incompatible explicit knobs", async (size) => {
  const out = await runLeaf(artProcedural, { size: size.key, candidates: 8, count: 1, seed: 7 });
  expect(out.items).toHaveLength(1);
  for (const item of out.items) {
    expect(item.attributes.size).toBe(size.key);
    expect(item.attributes.transparent).toBe(false);
    expect(validateArtworkContent(item.content.bytes, item.attributes)).toEqual([]);
  }
  expect(ArtProceduralParams.safeParse({ size: size.key, colors: size.colors.max + 1 }).success).toBe(false);
});

test.each(ART_SIZES.flatMap((size) => Object.keys(BACKDROP_THEMES).map((theme) => ({ size, theme }))))(
  "procedural backdrop $theme emits $size.key",
  async ({ size, theme }) => {
    const background = await runLeaf(backdropProcedural, { size: size.key, theme, seed: 7 });
    expect(background.items[0]?.attributes.size).toBe(size.key);
    expect(background.items[0]?.attributes.colors).toBeLessThanOrEqual(size.colors.max);
    for (const item of background.items)
      expect(validateBackdropContent(item.content.bytes, item.attributes)).toEqual([]);
  },
);
test("odd-width frames reject region counts larger than their mirrored half", () => {
  expect(ArtProceduralParams.safeParse({ size: "s17x18", regions: 163, symmetry: "mirror" }).success).toBe(false);
  expect(ArtProceduralParams.safeParse({ size: "s17x18", regions: 163 }).success).toBe(false);
  expect(ArtProceduralParams.safeParse({ size: "s17x18", regions: 163, symmetry: "none" }).success).toBe(true);
});
