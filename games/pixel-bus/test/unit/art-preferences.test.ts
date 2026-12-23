// 付费出图批量的偏好（ADR-0025 §1、§5，B2-0017 §4）：损失升序 → 保真分降序 → 条目顺序；读落件时记的属性，缺了或不是数就报错。
import type { RankedCandidate } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import { ART_PREFERENCES, BACKDROP_LOSS, PICTURE_LOSS, SPRITE_LOSS } from "../../src/server/art/preferences.ts";

const cases = [
  [PICTURE_LOSS, "picture_loss"],
  [SPRITE_LOSS, "sprite_loss"],
  [BACKDROP_LOSS, "backdrop_loss"],
] as const;

const candidates = (loss: string, rows: readonly (readonly [number, number])[]): RankedCandidate[] =>
  rows.map(([l, fidelity], index) => ({ index, attributes: { [loss]: l, fidelity } }));

test("the three preferences are registered under their ids", () => {
  expect(ART_PREFERENCES.map((p) => p.id)).toEqual(cases.map(([, loss]) => loss));
});

describe.each(cases)("%#: %s", (preference, loss) => {
  test("smaller loss first", () => {
    expect(
      preference.rank(
        candidates(loss, [
          [0.3, 0.9],
          [0.1, 0.5],
          [0.2, 0.95],
        ]),
      ),
    ).toEqual([1, 2, 0]);
  });

  test("equal loss: higher fidelity first", () => {
    expect(
      preference.rank(
        candidates(loss, [
          [0.2, 0.8],
          [0.2, 0.95],
          [0.2, 0.9],
        ]),
      ),
    ).toEqual([1, 2, 0]);
  });

  test("equal loss and fidelity: entry order; every index exactly once", () => {
    const ranked = preference.rank(
      candidates(loss, [
        [0.2, 0.9],
        [0.2, 0.9],
        [0.2, 0.9],
      ]),
    );
    expect(ranked).toEqual([0, 1, 2]);
  });

  test("ranks by the entries' own indexes, not by position, and one candidate ranks alone", () => {
    const listed: RankedCandidate[] = [
      { index: 4, attributes: { [loss]: 0.5, fidelity: 0.9 } },
      { index: 2, attributes: { [loss]: 0.1, fidelity: 0.9 } },
    ];
    expect(preference.rank(listed)).toEqual([2, 4]);
    expect(preference.rank([listed[0] as RankedCandidate])).toEqual([4]);
    expect(preference.rank([])).toEqual([]);
  });

  test("a missing or non-numeric loss is an error, not a quiet order", () => {
    expect(() => preference.rank([{ index: 0, attributes: { fidelity: 0.9 } }])).toThrow(new RegExp(loss));
    expect(() => preference.rank([{ index: 0, attributes: { [loss]: "0.1", fidelity: 0.9 } }])).toThrow(/number/);
    expect(() => preference.rank([{ index: 0, attributes: { [loss]: 0.1, fidelity: "0.9" } }])).toThrow(/number/);
  });

  test("a missing fidelity ranks after a present one at the same loss, like the pick rule", () => {
    expect(
      preference.rank([
        { index: 0, attributes: { [loss]: 0.1 } },
        { index: 1, attributes: { [loss]: 0.1, fidelity: 0.5 } },
      ]),
    ).toEqual([1, 0]);
  });

  test("another loss attribute does not count", () => {
    const other = cases.find(([, name]) => name !== loss)?.[1] as string;
    expect(() => preference.rank([{ index: 0, attributes: { [other]: 0.1, fidelity: 0.9 } }])).toThrow(
      new RegExp(loss),
    );
  });
});
