// 画面读数与画面模型（B2-0006 §8）：手写网格上的读数、确定性、合格测试、区间解析、损失与命中。
import { describe, expect, test } from "vitest";
import {
  artSizeByKey,
  assessPicture,
  PICTURE_MODEL,
  PICTURE_SPECS,
  type PictureModel,
  pictureGap,
  pictureModelProblems,
  resolvePicture,
  STANDARD_PICTURE,
} from "../../src/server/index.ts";
import { CHOICE_BANDS, PICTURE_GAMES, pictureReadings, SIZE_KEYS } from "../../src/shared/index.ts";
import { presetGrid } from "./support/presets.ts";

const grid = (rows: readonly string[]) => ({ width: (rows[0] as string).length, height: rows.length, rows });
const fill = (w: number, h: number, cell: (x: number, y: number) => string) =>
  grid(Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => cell(x, y)).join("")));

describe("picture readings", () => {
  test("one flat colour: one choice every step, nothing hidden, one block, no isolated bead", () => {
    expect(
      pictureReadings(
        fill(6, 6, () => "a"),
        10,
      ),
    ).toEqual({
      choice: 1,
      bandChoice: Array.from({ length: CHOICE_BANDS }, () => 1),
      narrow: 1,
      occludedShare: 0,
      topRegion: 1,
      bigShare: 1,
      noise: 0,
      rowColors: 1,
      locked: 0,
      leak: 0,
    });
  });

  test("band choice follows the progress: an open picture keeps its choices, a banded one never has more than one", () => {
    const stripes = pictureReadings(
      fill(6, 8, (x) => "abc"[Math.floor(x / 2)] as string),
      4,
    );
    expect(stripes.bandChoice).toHaveLength(CHOICE_BANDS);
    expect(stripes.bandChoice[0]).toBe(3);
    const bands = pictureReadings(
      fill(6, 6, (_, y) => "abc"[Math.floor(y / 2)] as string),
      6,
    );
    expect(bands.bandChoice.every((v) => v === 1)).toBe(true);
  });

  test("big share counts every block above two cars, not only the largest", () => {
    // 两条 3×8 的竖条各 24 珠：Smax 10 时都超过 2 车（20 珠），合计是整张；Smax 12 时都不超过。
    const two = fill(6, 8, (x) => (x < 3 ? "a" : "b"));
    expect(pictureReadings(two, 10).bigShare).toBe(1);
    expect(pictureReadings(two, 10).topRegion).toBeCloseTo(0.5, 3);
    expect(pictureReadings(two, 12).bigShare).toBe(0);
  });

  test("vertical stripes reach the bottom edge: every colour is offered and none is hidden", () => {
    const r = pictureReadings(
      fill(6, 8, (x) => "abc"[Math.floor(x / 2)] as string),
      4,
    );
    expect(r.occludedShare).toBe(0);
    expect(r.choice).toBeGreaterThan(2);
    expect(r.topRegion).toBeCloseTo(1 / 3, 3);
    expect(r.noise).toBe(0);
  });

  test("horizontal bands: only the lowest band is open, every step is narrow, the upper bands are hidden", () => {
    const r = pictureReadings(
      fill(6, 6, (_, y) => "abc"[Math.floor(y / 2)] as string),
      6,
    );
    expect(r.choice).toBe(1);
    expect(r.narrow).toBe(1);
    // 只有最下面一条（c）自己剥得到。
    expect(r.occludedShare).toBeCloseTo(2 / 3, 3);
  });

  test("a checkerboard is all isolated beads", () => {
    const r = pictureReadings(
      fill(6, 6, (x, y) => ((x + y) % 2 === 0 ? "a" : "b")),
      6,
    );
    expect(r.noise).toBe(1);
    expect(r.topRegion).toBeCloseTo(1 / 36, 3);
  });

  test("empty cells count as different neighbours and open the picture from below", () => {
    const r = pictureReadings(grid(["a.a", "...", "b.b"]), 3);
    expect(r.noise).toBe(1);
    expect(r.occludedShare).toBe(0);
  });

  test("the same grid gives the same readings; no bead throws", () => {
    const g = presetGrid("s30x32");
    expect(pictureReadings(g, 32)).toEqual(pictureReadings(g, 32));
    expect(() => pictureReadings(grid(["..", ".."]), 3)).toThrow(RangeError);
  });

  test("games defaults to PICTURE_GAMES; fewer games still reads every band; games < 1 throws", () => {
    const g = presetGrid("s30x32");
    expect(pictureReadings(g, 32, PICTURE_GAMES)).toEqual(pictureReadings(g, 32));
    const quick = pictureReadings(g, 32, 2);
    expect(quick.bandChoice).toHaveLength(CHOICE_BANDS);
    expect(quick.bandChoice.every((v) => v >= 1)).toBe(true);
    expect(() => pictureReadings(g, 32, 0)).toThrow(RangeError);
  });
});

describe("picture model (qualification, B2-0006 §8.4)", () => {
  test("the model passes with the presets", () => {
    expect(pictureModelProblems(PICTURE_MODEL, PICTURE_SPECS)).toEqual([]);
  });

  test("bad intervals, scales, sizes and profile names are reported", () => {
    const bad: PictureModel = {
      ...PICTURE_MODEL,
      scale: { ...PICTURE_MODEL.scale, noise: 0 },
      profiles: {
        rich: {
          title: "坏",
          base: {
            ...(PICTURE_MODEL.profiles.rich?.base as PictureModel["profiles"][string]["base"]),
            noise: [0.5, 0.2],
          },
          by_size: { s99x99: { noise: [0, 1] } } as never,
        },
      },
    };
    const problems = pictureModelProblems(bad, [{ ...STANDARD_PICTURE, by_size: { s17x18: { profile: "light" } } }]);
    expect(problems).toEqual(
      expect.arrayContaining([
        expect.stringContaining("scale of noise"),
        expect.stringContaining("rich.s17x18.noise"),
        expect.stringContaining("unknown size s99x99"),
        expect.stringContaining("unknown profile light"),
      ]),
    );
  });

  test("the standard preset resolves every loss key on every size; 17×18 and transparent use the light profile", () => {
    for (const size of SIZE_KEYS) {
      const r = resolvePicture(STANDARD_PICTURE, size);
      for (const key of r.model.keys) expect(r.intervals[key]).toBeDefined();
      expect(r.profile).toBe(size === "s17x18" ? "light" : "rich");
      expect(resolvePicture(STANDARD_PICTURE, size, "SUBJECT").profile).toBe("light");
    }
  });
});

describe("loss and hit", () => {
  test("inside the interval is 0; outside it is the distance in scales, on either side", () => {
    expect(pictureGap(0.5, [0.2, 0.8], 0.1)).toBe(0);
    expect(pictureGap(0.2, [0.2, 0.8], 0.1)).toBe(0);
    expect(pictureGap(0.0, [0.2, 0.8], 0.1)).toBeCloseTo(2, 9);
    expect(pictureGap(1.0, [0.2, 0.8], 0.1)).toBeCloseTo(2, 9);
  });

  test("a flat picture misses the rich profile and its loss is the sum of the gaps", () => {
    const size = artSizeByKey("s38x52");
    const a = assessPicture(
      fill(38, 52, () => "a"),
      size,
      0.95,
    );
    expect(a.hit).toBe(false);
    expect(a.gaps.fidelity).toBe(0);
    // 单色 38×52：每步只有一色可选、没有被别色挡住的珠子、整张一块、没有孤点；除保真分、平坦区孤点占比与硬边占比（没有
    // 孤点、没有硬边即为 0，都只有上沿）外，进损失的每项都越界。
    const upperOnly = ["fidelity", "flat_noise", "hard_edges"];
    for (const k of a.resolved.model.keys.filter((k) => !upperOnly.includes(k)))
      expect(a.gaps[k], k).toBeGreaterThan(0);
    expect(a.gaps.flat_noise).toBe(0);
    expect(a.gaps.hard_edges).toBe(0);
    expect(a.recorded).toEqual({ choice: 1 });
    const sum = a.resolved.model.keys.reduce((s, k) => s + (a.gaps[k] as number), 0);
    expect(a.loss).toBe(Math.round(sum * 100) / 100);
  });

  test("hard edges everywhere miss the 38×52 guard; the same layout in close-lightness hues does not", () => {
    const size = artSizeByKey("s38x52");
    // 2×2 的黑白块交错：每颗珠子都挨着明度大跳变。换成明度几乎相同的红与蓝，同样的布局没有硬边。
    const blocks = (a: string, b: string) =>
      fill(38, 52, (x, y) => ((Math.floor(x / 2) + Math.floor(y / 2)) % 2 === 0 ? a : b));
    expect(assessPicture(blocks("a", "f"), size, 0.95).gaps.hard_edges).toBeGreaterThan(0);
    expect(assessPicture(blocks("n", "J"), size, 0.95).gaps.hard_edges).toBe(0);
  });

  test("a picture inside every interval hits with loss 0", () => {
    // 区间名「轻」在 17×18 上：四色竖条每步都有几色可选，四项都在区间内。
    const size = artSizeByKey("s17x18");
    const a = assessPicture(
      fill(17, 18, (x) => "abcd"[Math.floor(x / 5) % 4] as string),
      size,
      0.9,
    );
    expect(a.resolved.profile).toBe("light");
    expect(a.gaps).toEqual(Object.fromEntries(a.resolved.model.keys.map((k) => [k, 0])));
    expect(a.hit).toBe(true);
    expect(a.loss).toBe(0);
  });
});
