// 像素画链路「瓦片拼接」（B2-0016 §7）：手画瓦片合法；同参数同种子同网格、铺满无空格、调色板键合法；主体有闭合描边
// （主体内部的格从画面角落沿四邻走不到）；加候选数不改前面的候选。
import { describe, expect, test } from "vitest";
import { artTileQuilt } from "../../../src/server/art/chains/tile-quilt/index.ts";
import { quilt, tilePatches } from "../../../src/server/art/chains/tile-quilt/quilt.ts";
import { BIG_TILES, SMALL_TILES, SUBJECT_TILES } from "../../../src/server/art/chains/tile-quilt/tiles.ts";
import { PALETTE } from "../../../src/shared/palette.ts";
import { runLeaf } from "../support/jobs.ts";

const KEYS = new Set(PALETTE.map((c) => c.key));
const OPTIONS = { step: 7, scale: 4, pattern_scale: 2 } as const;

describe("tiles", () => {
  test("big tiles are 8×8 and small tiles 6×6", () => {
    for (const t of BIG_TILES) expect(t.rows.map((r) => r.length)).toEqual(new Array(8).fill(8));
    for (const t of SMALL_TILES) expect(t.rows.map((r) => r.length)).toEqual(new Array(6).fill(6));
  });

  test("patches split same-colored areas that an outline separates", () => {
    const flower = BIG_TILES.find((t) => t.key === "flower");
    if (flower === undefined) throw new Error("no flower tile");
    const ids = tilePatches(flower);
    // 左上与右上两片花瓣同为主色，被描边隔开，是两块。
    expect(ids[1 * 8 + 1]).not.toBe(-1);
    expect(ids[1 * 8 + 1]).not.toBe(ids[1 * 8 + 6]);
  });
});

describe("quilt", () => {
  test.each(SUBJECT_TILES)("%s: filled, palette keys, and the subject is closed by its outline", (subject) => {
    const { grid } = quilt(38, 52, 7n, { ...OPTIONS, subject });
    expect(grid.rows).toHaveLength(52);
    for (const row of grid.rows) {
      expect(row).toHaveLength(38);
      for (const ch of row) expect(KEYS.has(ch)).toBe(true);
    }
    // 主体中心下方（脸下面）的格：沿四邻不穿过黑描边，走不到画面四角。
    const seen = new Set<string>();
    const stack: [number, number][] = [[19, 30]];
    let escaped = false;
    while (stack.length > 0 && !escaped) {
      const [x, y] = stack.pop() as [number, number];
      const key = `${x},${y}`;
      const ch = grid.rows[y]?.[x];
      if (ch === undefined || ch === "a" || seen.has(key)) continue;
      seen.add(key);
      if (x === 0 || y === 0 || x === 37 || y === 51) escaped = true;
      stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
    }
    expect(seen.size).toBeGreaterThan(0);
    expect(escaped).toBe(false);
  });

  test("the same seed gives the same grid; another seed a different one", () => {
    const a = quilt(38, 52, 11n, { ...OPTIONS, subject: "auto" });
    expect(quilt(38, 52, 11n, { ...OPTIONS, subject: "auto" })).toEqual(a);
    expect(quilt(38, 52, 12n, { ...OPTIONS, subject: "auto" }).grid).not.toEqual(a.grid);
  });

  test.each([
    [24, 28],
    [30, 32],
    [38, 42],
  ])("fits %i×%i", (width, height) => {
    const { grid } = quilt(width, height, 5n, { ...OPTIONS, scale: 2, subject: "auto" });
    expect(grid.rows.join("")).toHaveLength(width * height);
  });
});

describe("art_tile_quilt job", () => {
  test("more candidates keep the earlier ones", async () => {
    const run = (candidates: number) =>
      runLeaf(artTileQuilt, { candidates, count: candidates, seed: 3, pick_craft: "profile" });
    const [one, three] = [await run(1), await run(3)];
    const bytes = (out: typeof one) => out.items.map((i) => Buffer.from(i.content.bytes).toString("base64"));
    expect(bytes(three)).toContain(bytes(one)[0]);
  });
});
