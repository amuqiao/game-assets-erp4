// 选择器（B2-0016 §4）：`profile` 在 count = 1 时与现行最终挑选逐例一致；`admitted` 按序号取；重复跳过；不足照数交出。
import { describe, expect, test } from "vitest";
import { PICK_CRAFTS, type PickInput, pickArtworks } from "../../src/server/art/pick-craft.ts";
import { FINAL_PICK, type PickCandidate } from "../../src/server/art/picks.ts";

/** 确定的小随机数（线性同余），只给本测试造样例。 */
function lcg(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const grid = (n: number) => [`r${n}`];
const at = (rows: readonly string[], admitted: boolean, loss: number, fidelity: number | null): PickInput => ({
  rows,
  admitted,
  loss,
  fidelity,
});

describe("pick_craft/profile", () => {
  test("with count 1 it chooses exactly what the current final pick chooses", () => {
    const random = lcg(7);
    for (let round = 0; round < 300; round++) {
      const images = 1 + Math.floor(random() * 3);
      const assessments: { processed: PickCandidate[] }[] = [];
      const flat: PickInput[] = [];
      for (let i = 0; i < images; i++) {
        const processed: PickCandidate[] = [];
        const n = 1 + Math.floor(random() * 4);
        for (let k = 0; k < n; k++) {
          // 损失与保真分取少数几档，故意造出平局。
          const loss = Math.floor(random() * 3) / 2;
          const fidelity = Math.floor(random() * 3) / 2;
          const admitted = random() < 0.7;
          const twin = flat.length > 0 && random() < 0.2 ? Math.floor(random() * flat.length) : null;
          const rows = twin === null ? grid(flat.length) : (flat[twin] as PickInput).rows;
          const firstTwin = flat.findIndex((c) => c.rows === rows);
          processed.push({
            problems: admitted ? [] : ["颜色数"],
            duplicate_of: firstTwin >= 0 && firstTwin < flat.length ? `#${firstTwin}` : null,
            loss,
            fidelity,
          });
          flat.push(at(rows, admitted, loss, fidelity));
        }
        assessments.push({ processed });
      }
      const expected = FINAL_PICK.choose(assessments);
      const { picked } = pickArtworks("profile", flat, 1);
      const offsets = assessments.map((_, i) =>
        assessments.slice(0, i).reduce((sum, a) => sum + a.processed.length, 0),
      );
      expect(picked).toEqual(expected === null ? [] : [(offsets[expected.image] as number) + expected.candidate]);
    }
  });

  test("ranks by loss, then higher fidelity with a missing fidelity last, then position", () => {
    const candidates = [
      at(grid(0), true, 0.2, null),
      at(grid(1), true, 0.1, null),
      at(grid(2), true, 0.1, 0.5),
      at(grid(3), true, 0.2, null),
    ];
    expect(pickArtworks("profile", candidates, 4).picked).toEqual([2, 1, 0, 3]);
  });
});

describe("pick_craft/admitted", () => {
  test("takes admitted candidates in order, whatever their loss", () => {
    const candidates = [
      at(grid(0), false, 0, null),
      at(grid(1), true, 0.9, null),
      at(grid(2), true, 0.1, null),
      at(grid(3), true, 0, null),
    ];
    expect(pickArtworks("admitted", candidates, 2).picked).toEqual([1, 2]);
  });
});

describe("selector", () => {
  test("a grid equal to an earlier one is marked and never picked", () => {
    const candidates = [at(grid(0), true, 0.5, null), at(grid(0), true, 0, null), at(grid(1), true, 0.4, null)];
    for (const craft of PICK_CRAFTS.keys) {
      const result = pickArtworks(craft, candidates, 3);
      expect(result.duplicateOf).toEqual([null, 0, null]);
      expect(result.picked).not.toContain(1);
    }
  });

  test("hands over what is eligible when fewer than count, and nothing when none is admitted", () => {
    for (const craft of PICK_CRAFTS.keys) {
      expect(pickArtworks(craft, [at(grid(0), true, 0, null), at(grid(1), false, 0, null)], 3).picked).toEqual([0]);
      expect(pickArtworks(craft, [at(grid(0), false, 0, null)], 1).picked).toEqual([]);
    }
  });

  test("names the rule it used", () => {
    expect(pickArtworks("admitted", [at(grid(0), true, 0, null)], 1).rule).toBe(PICK_CRAFTS.ref("admitted"));
  });
});
