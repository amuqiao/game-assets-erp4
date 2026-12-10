// 补线（B2-0016 目录）：只补孤立断口——横、竖断口补线色，平行线之间与瞳孔高光不算，斜步补一个拐角，空格不画；
// 工具与函数同一结果。
import { describe, expect, test } from "vitest";
import { closeLines, type Grid } from "../../src/server/index.ts";
import { artworkCloseLinesTool } from "../../src/server/tools/artwork-close-lines.ts";

const grid = (rows: string[]): Grid => ({ width: rows[0]?.length ?? 0, height: rows.length, rows });
const diff = (a: Grid, b: Grid) => {
  const out: [number, number][] = [];
  for (let y = 0; y < a.height; y++)
    for (let x = 0; x < a.width; x++) if (a.rows[y]?.[x] !== b.rows[y]?.[x]) out.push([x, y]);
  return out;
};

describe("close_lines: only isolated gaps of a broken line", () => {
  test("a one-cell gap in a horizontal line is filled with the line color", () => {
    const g = grid(["aaaaaaa", "lllalll", "aaaaaaa"]);
    const out = closeLines(g);
    expect(out.grid.rows).toEqual(["aaaaaaa", "lllllll", "aaaaaaa"]);
    expect(out.changed).toBe(1);
  });

  test("a gap in a vertical line is filled too", () => {
    const g = grid(["ala", "ala", "aaa", "ala", "ala"]);
    expect(closeLines(g).grid.rows[2]).toBe("ala");
  });

  test("the row between two parallel lines is not a gap", () => {
    const g = grid(["aaaaa", "lllll", "aaaaa", "lllll", "aaaaa"]);
    expect(closeLines(g).changed).toBe(0);
  });

  test("a highlight inside one pupil (the same block around) is kept", () => {
    const g = grid(["aaaaa", "allla", "alfla", "allla", "aaaaa"]);
    expect(closeLines(g).changed).toBe(0);
  });

  test("a diagonal step gets one corner cell so the line is 4-connected", () => {
    const g = grid(["laaa", "alaa", "aala"]);
    const out = closeLines(g);
    // 背景也斜着断开，但只接线（两块加起来小的那条），补在自身块小的拐角（左下这片背景）。
    expect(diff(g, out.grid)).toEqual([
      [0, 1],
      [1, 2],
    ]);
  });

  test("empty cells are never painted", () => {
    const g = grid(["....", "l.ll", "...."]);
    expect(closeLines(g).changed).toBe(0);
  });
});

describe("artwork_close_lines tool", () => {
  test("returns the same grid and count as the function", async () => {
    const rows = ["aaaaaaa", "lllalll", "aaaaaaa"];
    expect(await artworkCloseLinesTool.run({ rows })).toEqual({ rows: ["aaaaaaa", "lllllll", "aaaaaaa"], changed: 1 });
  });
});
