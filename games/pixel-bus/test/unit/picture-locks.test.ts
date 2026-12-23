// 画面锁（B2-0006 §8.10）：闭合的单色环锁住里面、出口一侧开口即失效、差一两格的断口算漏缝、背景与地面不算锁。
import { describe, expect, test } from "vitest";
import { Geometry } from "../../src/shared/core/rules/board.ts";
import { openRows, pictureLocks } from "../../src/shared/index.ts";

const locks = (rows: string[]) => pictureLocks(new Geometry(rows[0]?.length ?? 0, rows.length, rows));

// 天空 t 包着一圈黑 a，里面黄 o；底行全是天空（背景）。
const RING = ["ttttttttt", "ttaaaaatt", "ttaoooatt", "ttaoooatt", "ttaoooatt", "ttaaaaatt", "ttttttttt"];
const withCell = (rows: string[], x: number, y: number, c: string) =>
  rows.map((r, i) => (i === y ? r.slice(0, x) + c + r.slice(x + 1) : r));

describe("picture locks", () => {
  test("a closed one-color ring locks what it encloses", () => {
    const r = locks(RING);
    expect(r.locked).toBeCloseTo(9 / 63, 3);
    expect(r.leak).toBe(0);
  });

  test("an opening on the exit side or the far side unlocks it, and the gap reads as a leak", () => {
    for (const [x, y] of [
      [4, 5],
      [4, 1],
      [2, 3],
    ] as const) {
      const r = locks(withCell(RING, x, y, "o"));
      expect(r.locked).toBe(0);
      expect(r.leak).toBeGreaterThan(0);
    }
  });

  test("a ring the same color as its filling is no lock", () => {
    expect(locks(RING.map((r) => r.replaceAll("a", "o")))).toEqual({ locked: 0, leak: 0 });
  });

  test("the color that fills the bottom row is front, not a lock", () => {
    // 天空包住整个主体，但它铺满底行：开局就能动。
    const r = locks(["ttttt", "tooot", "tooot", "ttttt"]);
    expect(r.locked).toBe(0);
  });

  test("a wide opening is neither a lock nor a leak", () => {
    const open = ["ttttttttt", "ttaaaaatt", "ttaoooatt", "ttaoooatt", "ttaoooatt", "ttooooott", "ttttttttt"];
    expect(locks(open)).toEqual({ locked: 0, leak: 0 });
  });

  test("a wall inside the opening rows opens with them; only locks above the opening count", () => {
    // 50 行的天空，主体黄色一片，一道横贯的黑线：在开局区里不算锁，在开局区之上才锁住上面。
    const H = 50;
    const at = (lineRow: number) =>
      Array.from({ length: H }, (_, y) => (y === lineRow ? "a".repeat(10) : y < 10 ? "tttoooottt" : "tttttttttt"));
    expect(locks(at(H - openRows(H))).locked).toBe(0);
    expect(locks(at(H - openRows(H) - 1)).locked).toBeGreaterThan(0);
  });

  test("readings are proportions in [0, 1]", () => {
    const r = locks(RING);
    for (const v of [r.locked, r.leak]) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });
});
