// 画作管线（B2-0005 §2–§5）：预设尺寸与颜色区间、两套提示词、两套构图（留空去背景取前景、保留空格；铺满不透明整图居中切格，
// R63）、多切法切格、超上限合并、颜色不足拒收、准入逐条、挑选与确定性。夹具：三张设计图（品红底白色雪人、带镂空的甜甜圈、含近背景色的
// 主体）与由试验画作栅格化的 17×18 品红底单主体、24×28 与 38×52 铺满场景（B2-0014 §1）。

import { readFileSync } from "node:fs";
import { encodePng } from "@erp4/sdk/png";
import { describe, expect, test } from "vitest";
import {
  ART_SIZES,
  type Assessment,
  admissionChecks,
  artSizeByKey,
  assessImage,
  CUT_SHIFTS,
  chooseCandidate,
  deltaE2000,
  type Grid,
  type Lab,
  LOOP_MIN_DELTA,
  mergeToN,
  nearestPalette,
  PALETTE_LAB,
  type ProcessSettings,
  paletteDistance,
  rgbToLab,
  withTransparent,
} from "../../src/server/index.ts";
import { PALETTE } from "../../src/shared/index.ts";
import { PALETTE_SIZE, PICTURE_MIN_DELTA_E } from "../../src/shared/limits.ts";
import { SIZE_PRESETS } from "../../src/shared/sizes.ts";
import {
  donut,
  gradient,
  MAGENTA,
  nearBackground,
  PINK_PURPLE,
  type Rgb,
  sectors,
  snowman,
  tiny,
} from "./support/images.ts";

const grid = (rows: string[]): Grid => ({ width: rows[0]?.length ?? 0, height: rows.length, rows });
const count = (g: Grid, key: string) => [...g.rows.join("")].filter((c) => c === key).length;
const beadsOf = (g: Grid) => g.rows.join("").replaceAll(".", "").length;
const colorSet = (g: Grid) => new Set(g.rows.join("").replaceAll(".", ""));
const fixture = (name: string) =>
  new Uint8Array(readFileSync(new URL(`../fixtures/artworks/${name}`, import.meta.url)));
const S17 = artSizeByKey("s17x18");
const S24 = artSizeByKey("s24x28");
const S38 = artSizeByKey("s38x52");
/** 24×28 with the pre-R43 color range: for pipeline steps exercised on fixtures with few colors. */
const S24_LOOSE = { ...S24, colors: { min: 2, max: 8 } };
/** 只跑「无固定步骤」：这里测切格与合并，加工在 art-process 里测。 */
const LOOP = { loop_candidates: 4, loop_keep: 1 } as const;
const BASE: ProcessSettings = { crafts: ["base"], variants: 1, loop_steps: 0, ...LOOP, seed: 0, image: 0 };
const assess = (bytes: Uint8Array, size: Parameters<typeof assessImage>[1]) => assessImage(bytes, size, BASE);
const hex = (key: string): Rgb => PALETTE.find((c) => c.key === key)?.rgb as unknown as Rgb;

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

  test("the lightness parametric factor kL divides the lightness term only", () => {
    // Pure lightness difference: kL = 2 halves it; a pure hue difference is unchanged.
    expect(deltaE2000([40, 0, 0], [60, 0, 0], 2)).toBeCloseTo(deltaE2000([40, 0, 0], [60, 0, 0]) / 2, 6);
    expect(deltaE2000([50, 20, 0], [50, 0, 20], 2)).toBeCloseTo(deltaE2000([50, 20, 0], [50, 0, 20]), 6);
  });

  test("mapping a pixel to the palette keeps a vivid color vivid: a deep red off the palette maps to a red, not a brown", () => {
    // #bb1425 (a red the image model draws) is closer in lightness to the duller red-brown.
    const hueOf = ([, a, b]: Lab) => (Math.atan2(b, a) * 180) / Math.PI;
    const chromaOf = ([, a, b]: Lab) => Math.hypot(a, b);
    const red = rgbToLab(0xbb, 0x14, 0x25);
    const got = PALETTE_LAB[nearestPalette(red)] as Lab;
    expect(Math.abs(hueOf(got) - hueOf(red))).toBeLessThan(10);
    expect(Math.abs(chromaOf(got) - chromaOf(red))).toBeLessThan(15);
  });

  test("the palette has distinct keys and colors; near colors exist only across pictures, never within one", () => {
    expect(PALETTE).toHaveLength(PALETTE_SIZE);
    expect(new Set(PALETTE.map((c) => c.key)).size).toBe(PALETTE_SIZE);
    expect(new Set(PALETTE.map((c) => c.hex)).size).toBe(PALETTE_SIZE);
    for (let i = 0; i < PALETTE.length; i++)
      for (let j = i + 1; j < PALETTE.length; j++) expect(paletteDistance(i, j)).toBeGreaterThan(0);
  });
});

/** More colors than the 17×18 upper limit, far from the magenta background. */
const TOO_MANY: Rgb[] = ["l", "J", "x", "B", "R", "Y", "K", "a"].map((k) => hex(k));

describe("preset sizes and prompts (B2-0005 §2–§3, R24, R25)", () => {
  test("five presets mirror the shared size table (colors, Smax); only 17×18 leaves space", () => {
    expect(ART_SIZES.map((s) => [s.key, s.width, s.height, s.colors.min, s.colors.max, s.smax])).toEqual(
      SIZE_PRESETS.map((p) => [p.key, p.width, p.height, p.colors.min, p.colors.max, p.seatCap]),
    );
    expect(ART_SIZES.filter((s) => s.composition === "SUBJECT").map((s) => s.key)).toEqual(["s17x18"]);
    expect(() => artSizeByKey("s20x20")).toThrow("unknown artwork size s20x20");
  });
});

describe("single subject (17×18): background removed, subject framed to 17:18", () => {
  test("① a white subject on magenta is kept: the background comes from the edges, not from brightness", () => {
    const a = assess(snowman(), S17);
    expect(a.background).toEqual({ kind: "COLOR", hex: "#ff00ff", purity: 1 });
    expect(a.problems).toEqual([]);
    const g = a.chosen?.grid as Grid;
    expect([g.width, g.height]).toEqual([17, 18]);
    // White is the snowman's body: the most beads of any color.
    expect(count(g, "f")).toBeGreaterThan(beadsOf(g) / 2);
    // Each part takes its nearest palette color (white body, red scarf, black hat, orange nose).
    const keyOf = (rgb: Rgb) => PALETTE[nearestPalette(rgbToLab(...rgb))]?.key;
    const PARTS: Rgb[] = [
      [250, 250, 248],
      [222, 50, 45],
      [28, 28, 34],
      [245, 138, 31],
    ];
    expect(colorSet(g)).toEqual(new Set(PARTS.map(keyOf)));
    expect(a.chosen?.merges).toEqual([]);
  });

  test("② the donut's hole is background although it does not touch the edge (no connectivity required)", () => {
    const a = assess(donut(), S17);
    expect(a.problems).toEqual([]);
    const g = a.chosen?.grid as Grid;
    const [cx, cy] = [Math.floor(g.width / 2), Math.floor(g.height / 2)];
    for (const [x, y] of [
      [cx, cy],
      [cx - 1, cy],
      [cx, cy - 1],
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
    // Without the exclusion the pink-purple would map to grape purple (R), which is ΔE < 20 from magenta.
    const lab = rgbToLab(...PINK_PURPLE);
    const nearest = PALETTE_LAB.reduce(
      (best, p, i) => (deltaE2000(lab, p) < deltaE2000(lab, PALETTE_LAB[best] as typeof p) ? i : best),
      0,
    );
    expect(PALETTE[nearest]?.key).toBe("R");
    expect(deltaE2000(lab, rgbToLab(...MAGENTA))).toBeGreaterThan(12);

    const a = assess(nearBackground(), S17);
    expect(a.excluded).toContain("R");
    const magenta = rgbToLab(...MAGENTA);
    for (const k of a.excluded)
      expect(deltaE2000(magenta, PALETTE_LAB[PALETTE.findIndex((c) => c.key === k)] as Lab)).toBeLessThan(20);
    expect(a.problems).toEqual([]);
    const g = a.chosen?.grid as Grid;
    for (const k of a.excluded) expect(count(g, k)).toBe(0);
    // The dark green frame and the yellow heart map to their nearest colors; the pink-purple takes a third, allowed one.
    const nearestKey = (rgb: Rgb) => PALETTE[nearestPalette(rgbToLab(...rgb))]?.key;
    const set = colorSet(g);
    expect(set.size).toBe(3);
    expect(set).toContain(nearestKey([31, 107, 58]));
    expect(set).toContain(nearestKey([249, 210, 43]));
    for (const k of set) expect(a.excluded).not.toContain(k);
  });

  test("the rasterized trial strawberry (magenta, single subject): 17×18 with margins, three colors, high fidelity", () => {
    const a = assess(fixture("subject-strawberry-17x18.png"), S17);
    expect(a.problems).toEqual([]);
    const g = a.chosen?.grid as Grid;
    expect([g.width, g.height]).toEqual([17, 18]);
    // Red berry, green leaves and one darker red for the shading.
    const set = colorSet(g);
    expect(set.size).toBe(3);
    expect(set).toContain("l");
    expect(set).toContain("B");
    expect(beadsOf(g)).toBeLessThan(17 * 18);
    expect(a.chosen?.fidelity).toBeGreaterThan(0.85);
    // Accent colors: fewer beads than Smax 15 (the stem and leaves; the red berry is far more).
    expect(a.chosen?.accents).toEqual(
      [...colorSet(g)].sort().flatMap((k) => (count(g, k) < 15 ? [{ key: k, beads: count(g, k) }] : [])),
    );
    expect(a.chosen?.accents.map((c) => c.key)).not.toContain("l");
  });

  test("more colors than the upper limit merge down to it with the boundary-weighted criterion", () => {
    const a = assess(sectors(TOO_MANY), S17);
    expect(a.problems).toEqual([]);
    expect(a.chosen?.quantized_colors).toBe(TOO_MANY.length);
    expect(colorSet(a.chosen?.grid as Grid).size).toBe(S17.colors.max);
    expect(a.chosen?.merges.map((m) => m.colors)).toEqual(
      Array.from({ length: TOO_MANY.length - S17.colors.max }, (_, i) => TOO_MANY.length - 1 - i),
    );
    const steps = a.chosen?.merges ?? [];
    expect(steps.every((s) => s.fidelity > 0 && s.fidelity < 1)).toBe(true);
    // The artwork fidelity is the pixel agreement after merging (merged colors are compared after recoloring).
    expect(a.chosen?.fidelity).toBeGreaterThan(0.85);
  });
});

describe("filled (24×28 and up): an opaque whole picture, cut edge to edge (R63)", () => {
  test("the whole picture is cut without removing a background: every cell is a bead, colours within range", () => {
    const a = assess(fixture("scene-snowman-24x28.png"), S24);
    expect(a.problems).toEqual([]);
    expect(a.background).toBeNull();
    expect(a.subject_share).toBeNull();
    const g = a.chosen?.grid as Grid;
    expect(beadsOf(g)).toBe(24 * 28);
    expect(colorSet(g).size).toBeLessThanOrEqual(S24.colors.max);
    expect(a.chosen?.fidelity).toBeGreaterThan(0.8);
  });

  test("the frame is the centre of the image at the preset aspect ratio (crop only, no stretch)", () => {
    const a = assess(fixture("scene-island-38x52.png"), S38);
    const f = a.frame as NonNullable<Assessment["frame"]>;
    expect(f.w / f.h).toBeCloseTo(38 / 52, 6);
    const square = assess(snowman(), S24).frame as NonNullable<Assessment["frame"]>;
    expect(square.h).toBe(512);
    expect(square.x).toBeCloseTo((512 - square.w) / 2, 6);
    expect(square.y).toBe(0);
  });

  test("a filled picture with transparent pixels is refused, not mapped to some colour", () => {
    const [w, h] = [48, 56];
    const data = new Uint8Array(w * h * 4).fill(255);
    data[3] = 0;
    const bytes = encodePng({ width: w, height: h, data, channels: 4 });
    expect(assess(bytes, S24).problems).toEqual([expect.stringContaining("铺满的图有 1 个透明像素")]);
  });

  test("nine cuts are tried and the most agreeing one is used", () => {
    const a = assess(fixture("scene-snowman-24x28.png"), S24);
    expect(a.cuts.map((c) => c.shift)).toEqual(CUT_SHIFTS);
    const best = Math.max(...a.cuts.map((c) => c.agreement));
    expect(a.cuts.find((c) => c.shift === a.chosen?.shift)?.agreement).toBe(best);
  });

  test("a picture too poor in colours for the size is refused as 「颜色不足」 (admission is per candidate)", () => {
    const a = assess(sectors([hex("l"), hex("J")]), S38);
    expect(a.problems).toEqual([]);
    expect(a.processed.map((c) => c.problems)).toEqual([[expect.stringContaining("颜色不足")]]);
  });

  test("a filled picture is merged down to the upper limit, the background included", () => {
    const a = assess(sectors(TOO_MANY), withTransparent(S17, false));
    expect(colorSet(a.chosen?.grid as Grid).size).toBe(S17.colors.max);
  });
});

describe("admission for the preset (B2-0005 §5)", () => {
  test("each condition is reported with its rule and the actual value", () => {
    const ok = grid(["llJJ", "xxBB"]);
    const s = { ...S24_LOOSE, width: 4, height: 2 };
    expect(admissionChecks(ok, s).map((c) => [c.id, c.title, c.ok])).toEqual([
      ["SIZE", "尺寸", true],
      ["COLORS", "颜色数", true],
      ["DISTINCT", "同图色差", true],
      ["EMPTY", "空格", true],
      ["EXIT", "能出珠", true],
    ]);
    // Two near colors of the palette (grey white and pure white) in one picture fail the distinct-colors check.
    const near = grid(["eeJJ", "ffBB"]);
    expect(
      paletteDistance(
        PALETTE.findIndex((c) => c.key === "e"),
        PALETTE.findIndex((c) => c.key === "f"),
      ),
    ).toBeLessThan(PICTURE_MIN_DELTA_E);
    expect(admissionChecks(near, s).find((c) => c.id === "DISTINCT")).toMatchObject({ ok: false });
    expect(admissionChecks(ok, S24).find((c) => c.id === "SIZE")).toMatchObject({
      ok: false,
      actual: "4×2",
      expected: "24×28",
    });
    expect(admissionChecks(grid(["llJJ", "xx.B"]), s).find((c) => c.id === "EMPTY")).toMatchObject({
      ok: false,
      actual: "1 格",
      expected: "不允许（铺满）",
    });
    const subject = { ...S17, width: 4, height: 2 };
    expect(admissionChecks(grid(["ll..", "...."]), subject).find((c) => c.id === "EMPTY")?.ok).toBe(true);
    expect(admissionChecks(grid(["llJJ", "...."]), subject).find((c) => c.id === "EXIT")?.ok).toBe(true);
    // A bead reaches the bottom edge through empty cells.
    expect(
      admissionChecks(grid(["llll", "l..l", "...."]), { ...subject, height: 3 }).find((c) => c.id === "EXIT")?.ok,
    ).toBe(true);
    expect(admissionChecks(grid(["....", "...."]), subject).find((c) => c.id === "EXIT")?.ok).toBe(false);
    const over = S17.colors.max + 1;
    const many = grid([
      PALETTE.slice(0, over)
        .map((c) => c.key)
        .join(""),
    ]);
    expect(admissionChecks(many, { ...subject, width: over, height: 1 }).find((c) => c.id === "COLORS")).toMatchObject({
      ok: false,
      actual: `${over}（颜色太多）`,
    });
  });
});

describe("rejections, pick and determinism", () => {
  test("a background that is not one flat color is refused at step 1", () => {
    const a = assess(gradient(), S17);
    expect(a.problems).toEqual([expect.stringMatching(/^背景不是纯色：边缘与主导色同色的比例 [\d.]+%，至少 70%$/)]);
    expect(a.cuts).toEqual([]);
  });

  test("a subject under 4% of the picture is refused at step 2", () => {
    const a = assess(tiny(), S17);
    expect(a.problems).toEqual([expect.stringMatching(/^主体太小：占画面 [\d.]+%，至少 4%$/)]);
  });

  test("an unreadable file is a reason, not a throw", () => {
    expect(assess(Uint8Array.of(1, 2, 3), S17).problems).toEqual([
      expect.stringMatching(/^图片无法读取（PNG_SIGNATURE）/),
    ]);
  });

  test("a transparent background (single subject): transparent pixels are background, no palette color left out", () => {
    const size = 128;
    const data = new Uint8Array(size * size * 4);
    for (let y = 32; y < 96; y++)
      for (let x = 32; x < 96; x++) data.set(x < 64 ? [224, 51, 46, 255] : [47, 111, 214, 255], (y * size + x) * 4);
    for (let y = 80; y < 96; y++) for (let x = 32; x < 96; x++) data.set([249, 210, 43, 255], (y * size + x) * 4);
    const a = assess(encodePng({ width: size, height: size, data }), S17);
    expect(a.background).toEqual({ kind: "TRANSPARENT", hex: null, purity: 1 });
    expect(a.excluded).toEqual([]);
    expect(a.problems).toEqual([]);
  });

  test("the same bytes and preset give the same assessment", () => {
    const bytes = fixture("scene-snowman-24x28.png");
    expect(assess(bytes, S24)).toEqual(assess(Uint8Array.from(bytes), S24));
    expect(assess(donut(), S17)).toEqual(assess(donut(), S17));
  });

  const pick = (assessments: readonly Assessment[]) => chooseCandidate(assessments);

  test("the pick: admitted, distinct candidates; smaller loss, then higher fidelity, then earlier (R62, R64)", () => {
    const [snow, berry, bad] = [
      assess(snowman(), S17),
      assess(fixture("subject-strawberry-17x18.png"), S17),
      assess(gradient(), S17),
    ];
    expect(colorSet(snow.chosen?.grid as Grid).size).toBe(4);
    expect(colorSet(berry.chosen?.grid as Grid).size).toBe(3);
    expect(bad.processed).toEqual([]);
    expect(pick([bad, berry])).toEqual({ image: 1, candidate: 0 });
    expect(pick([bad])).toBeNull();
    type Candidate = Assessment["processed"][number];
    const variants = (a: Assessment, ...over: Partial<Candidate>[]): Assessment => ({
      ...a,
      processed: over.map((o) => ({ ...(a.processed[0] as Candidate), ...o })),
    });
    // 损失小的胜；损失相同时保真分高的胜；再相同取靠前的。
    expect(pick([variants(snow, { loss: 2 }, { loss: 1 })])).toEqual({ image: 0, candidate: 1 });
    expect(pick([variants(snow, { loss: 0, fidelity: 0.85 }, { loss: 0, fidelity: 0.95 })])).toEqual({
      image: 0,
      candidate: 1,
    });
    expect(pick([variants(snow, { loss: 0 }), variants(snow, { loss: 0 })])).toEqual({
      image: 0,
      candidate: 0,
    });
    // 不准入的与重复的不参与。
    expect(
      pick([variants(snow, { loss: 0, problems: ["颜色不足"] }, { loss: 3 }, { loss: 1, duplicate_of: "补线" })]),
    ).toEqual({ image: 0, candidate: 1 });
  });

  test("the loop is a beam: each chain hands over at most loop_keep candidates ranked by the chain pick; each kept step lowers the loss by at least the minimum (R65)", () => {
    const bytes = sectors(["l", "J", "x", "B", "R", "Y"].map(hex), 0.6);
    const settings = (loop_steps: number, loop_keep: number): ProcessSettings => ({
      crafts: ["base", "lines", "split"],
      variants: 1,
      loop_steps,
      ...LOOP,
      loop_keep,
      seed: 3,
      image: 0,
    });
    // 不变量与步数、束宽无关：注入 2 步、保留 2 个（38×52 一步要量十几次画面，跑上限太慢）。
    const [steps, keep] = [2, 2];
    const off = assessImage(bytes, S38, settings(0, keep));
    const on = assessImage(bytes, S38, settings(steps, keep));
    expect(assessImage(bytes, S38, settings(steps, keep))).toEqual(on);
    for (const c of off.processed) {
      expect(c.stop).toBe("OFF");
      expect(c.rank).toBe(1);
      expect(c.steps.every((s) => s.source === "PLAN")).toBe(true);
    }
    expect(on.chains).toHaveLength(off.chains.length);
    expect(on.processed.some((c) => c.steps.some((s) => s.source === "LOOP"))).toBe(true);
    for (const chain of on.chains) {
      const handed = on.processed.filter((c) => c.craft === chain.craft && c.variant === chain.variant);
      expect(handed.length).toBeGreaterThanOrEqual(1);
      expect(handed.length).toBeLessThanOrEqual(keep);
      expect(handed.map((c) => c.rank)).toEqual(handed.map((_, r) => r + 1));
      // 名次按链路内挑选（损失小在前；取整到两位后不倒序）。
      for (let r = 1; r < handed.length; r++)
        expect((handed[r] as (typeof handed)[number]).loss).toBeGreaterThanOrEqual(
          (handed[r - 1] as (typeof handed)[number]).loss,
        );
      expect(["HIT", "NO_GAIN", "MAX_STEPS", "NOT_ADMITTED"]).toContain(chain.stop);
      expect(chain.rounds.length).toBeLessThanOrEqual(steps);
      for (const round of chain.rounds) {
        expect(round.finalists.length).toBeLessThanOrEqual(Math.min(LOOP.loop_candidates, round.screened));
        // 只有降够了的才保留；保留的名次不重复且不超过束宽。
        const kept = round.finalists.filter((f) => f.kept !== null);
        for (const f of kept) expect(f.improved).toBe(true);
        expect(new Set(kept.map((f) => f.kept)).size).toBe(kept.length);
        for (const f of kept) expect(f.kept as number).toBeLessThanOrEqual(keep);
      }
      for (const c of handed) {
        // 每保留一步，损失至少降 LOOP_MIN_DELTA（相对出发状态；取整到两位，留半个最小单位的余量）。
        const losses = [chain.start_loss, ...c.steps.filter((s) => s.source === "LOOP").map((s) => s.loss as number)];
        for (let k = 1; k < losses.length; k++)
          expect(losses[k]).toBeLessThanOrEqual((losses[k - 1] as number) - LOOP_MIN_DELTA + 0.005);
        if (c.stop === "HIT") expect(c.hit).toBe(true);
      }
    }
  });

  test("the final pick only chooses among the handed-over candidates that are admitted", () => {
    const bytes = sectors(["l", "J", "x", "B", "R", "Y"].map(hex), 0.6);
    const a = assessImage(bytes, S24, { ...BASE, crafts: ["base", "lines"], loop_steps: 1, loop_keep: 2 });
    const chosen = chooseCandidate([a]);
    if (chosen !== null) expect(a.processed[chosen.candidate]?.problems).toEqual([]);
  });

  test("the artwork-stage merge is mergeToN to the upper limit (one implementation)", () => {
    const a = assess(sectors(TOO_MANY), S17);
    const steps = a.chosen?.merges ?? [];
    // Re-merging the result to the same limit is a no-op, and merging further continues from it.
    expect(mergeToN(a.chosen?.grid as Grid, S17.colors.max).steps).toEqual([]);
    expect(steps.map((s) => s.deltaE)).toEqual(
      steps.map((s) =>
        paletteDistance(
          PALETTE.findIndex((c) => c.key === s.pair[0]),
          PALETTE.findIndex((c) => c.key === s.pair[1]),
        ),
      ),
    );
  });
});
