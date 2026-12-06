// 画面锁（B2-0006 §8.10）：闭合的单色环锁住里面、出口一侧开口即失效、差一两格的断口算漏缝、背景与地面不算锁。
import { describe, expect, test } from "vitest";
import { pictureLocks } from "../../src/shared/index.ts";
import { Geometry } from "../../src/shared/rules/board.ts";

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

  test("readings are proportions in [0, 1]", () => {
    const r = locks(RING);
    for (const v of [r.locked, r.leak]) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });
});
