// Curves (ADR-0026 §3–§4, ADR-0027 §2): the k-th entry of the curve's product wants row k of `initial`, then `cycle`
// repeats; the curve allocator fills along it (matching rows first, rows met first, then recommended, then newest),
// and the selectors it derives read, per distinct row condition, the first T matching candidates (matched before
// limited).
import { describe, expect, test } from "vitest";
import {
  type AllocationCandidate,
  type AllocationCell,
  type AllocationInput,
  allocateByCurve,
  allocationSelectors,
  type CurveDeclaration,
  curveAllocator,
  curveRowAt,
  defineAllocator,
  EMPTY_REASONS,
  matchesRow,
  meetsRow,
  rangeMisses,
} from "../../src/index.ts";

const byKey: CurveDeclaration = {
  product: "level",
  initial: [
    { key: "p1", match: { attributes: { curve_key: "p1" } }, ranges: { width: { min: 10, max: 20 } } },
    { key: "p2", match: { attributes: { curve_key: "p2" } } },
  ],
  cycle: [
    { key: "c1", match: { attributes: { curve_key: "c1" } } },
    { key: "c2", match: { attributes: { curve_key: "c2" } } },
  ],
};

const byGrade: CurveDeclaration = {
  product: "card",
  initial: [],
  cycle: [
    { key: "easy", match: { grade: "common" } },
    { key: "hard", match: { grade: "rare" } },
  ],
};

const cell = (n: number, product = "level", item_id: string | null = null, target = true): AllocationCell => ({
  cell_id: `c${n}`,
  product,
  item_id,
  target,
});

const candidate = (
  n: number,
  attributes: Record<string, string | number>,
  extra: { recommended?: boolean; second?: number; grade?: string; product?: string } = {},
): AllocationCandidate => ({
  item_id: `i${String(n).padStart(2, "0")}`,
  product: extra.product ?? "level",
  attributes,
  grade: extra.grade ?? "UNGRADED",
  recommended: extra.recommended ?? false,
  created_at: `2026-01-01T00:00:${String(extra.second ?? n).padStart(2, "0")}.000Z`,
});

/** One slot per cell, in order. */
function input(
  cells: readonly AllocationCell[],
  candidates: readonly AllocationCandidate[],
  mode: AllocationInput["mode"] = "EMPTY_ONLY",
): AllocationInput {
  return {
    mode,
    slots: cells.map((c, i) => ({ slot_id: `s${i + 1}`, name: `s${i + 1}`, conditions: [], cells: [c] })),
    candidates,
  };
}

describe("rows by order", () => {
  test("the k-th entry wants row k of initial, then cycle repeats; no cycle means no row past initial", () => {
    expect([0, 1, 2, 3, 4, 5].map((k) => curveRowAt(byKey, k)?.key)).toEqual(["p1", "p2", "c1", "c2", "c1", "c2"]);
    expect(curveRowAt({ ...byKey, cycle: [] }, 2)).toBeNull();
    expect([0, 1, 2].map((k) => curveRowAt(byGrade, k)?.key)).toEqual(["easy", "hard", "easy"]);
  });

  test("a row matches by stored grade or attribute equality; it is met when every range holds", () => {
    const p1 = byKey.initial[0];
    if (p1 === undefined) throw new Error("fixture");
    expect(matchesRow(p1, { grade: "UNGRADED", attributes: { curve_key: "p1" } })).toBe(true);
    expect(matchesRow(p1, { grade: "UNGRADED", attributes: { curve_key: "p2" } })).toBe(false);
    expect(matchesRow({ key: "r", match: { grade: "rare" } }, { grade: "rare", attributes: {} })).toBe(true);
    expect(rangeMisses(p1, { curve_key: "p1", width: 30 })).toEqual([
      { attribute: "width", actual: 30, min: 10, max: 20 },
    ]);
    expect(rangeMisses(p1, { curve_key: "p1" })).toEqual([{ attribute: "width", actual: null, min: 10, max: 20 }]);
    expect(meetsRow(p1, { grade: "UNGRADED", attributes: { curve_key: "p1", width: 10 } })).toBe(true);
    expect(meetsRow(p1, { grade: "UNGRADED", attributes: { curve_key: "p1", width: 21 } })).toBe(false);
  });
});

describe("allocating along a curve", () => {
  test("rows met first, then recommended, then newest; an item is used once; past initial the cycle repeats", () => {
    const candidates = [
      candidate(1, { curve_key: "p1", width: 30 }, { recommended: true, second: 50 }),
      candidate(2, { curve_key: "p1", width: 15 }),
      candidate(3, { curve_key: "p2" }),
      candidate(4, { curve_key: "c1" }),
      candidate(5, { curve_key: "c2" }),
      candidate(6, { curve_key: "c1" }),
    ];
    const out = allocateByCurve(
      byKey,
      input(
        [1, 2, 3, 4, 5].map((n) => cell(n)),
        candidates,
      ),
    );
    expect(out.assignments).toEqual([
      { cell_id: "c1", item_id: "i02", empty_reason: null },
      { cell_id: "c2", item_id: "i03", empty_reason: null },
      { cell_id: "c3", item_id: "i06", empty_reason: null },
      { cell_id: "c4", item_id: "i05", empty_reason: null },
      { cell_id: "c5", item_id: "i04", empty_reason: null },
    ]);
  });

  test("without a met candidate a matching one is used; without a match the cell stays empty with the reason", () => {
    const out = allocateByCurve(
      byKey,
      input(
        [cell(1), cell(2), cell(3)],
        [candidate(1, { curve_key: "p1", width: 99 }), candidate(2, { curve_key: "c9" })],
      ),
    );
    expect(out.assignments[0]).toEqual({ cell_id: "c1", item_id: "i01", empty_reason: null });
    expect(out.assignments[1]).toEqual({
      cell_id: "c2",
      item_id: null,
      empty_reason: {
        code: EMPTY_REASONS.CURVE_OUT_OF_STOCK,
        message: "曲线行 p2（level 第 2 个）缺货：没有可用的 curve_key=p2",
      },
    });
    expect(out.assignments[2]?.empty_reason?.code).toBe(EMPTY_REASONS.CURVE_OUT_OF_STOCK);
  });

  test("every entry of the curve's product counts, targets or not; only targets get an assignment, exactly one each", () => {
    const out = allocateByCurve(
      byGrade,
      input(
        [cell(1, "card", "kept", false), cell(2, "card"), cell(3, "other", null, false), cell(4, "card")],
        [
          candidate(1, {}, { product: "card", grade: "common" }),
          candidate(2, {}, { product: "card", grade: "rare" }),
          candidate(3, {}, { product: "card", grade: "common", second: 59 }),
        ],
      ),
    );
    // c1 is entry 0 (easy) but not a target; c2 is entry 1 (hard), c4 entry 2 (easy).
    expect(out.assignments).toEqual([
      { cell_id: "c2", item_id: "i02", empty_reason: null },
      { cell_id: "c4", item_id: "i03", empty_reason: null },
    ]);
  });

  test("a curve with no row for an entry leaves it empty with CURVE_NO_ROW", () => {
    const out = allocateByCurve({ ...byKey, cycle: [] }, input([cell(1), cell(2), cell(3)], []));
    expect(out.assignments.map((a) => a.empty_reason?.code)).toEqual([
      EMPTY_REASONS.CURVE_OUT_OF_STOCK,
      EMPTY_REASONS.CURVE_OUT_OF_STOCK,
      EMPTY_REASONS.CURVE_NO_ROW,
    ]);
  });

  test("ALL mode: items held by cells that are not targets are never given to a target", () => {
    const out = allocateByCurve(
      byGrade,
      input(
        [cell(1, "card", "i01", false), cell(2, "card", "i02")],
        [candidate(1, {}, { product: "card", grade: "rare" }), candidate(2, {}, { product: "card", grade: "rare" })],
        "ALL",
      ),
    );
    expect(out.assignments).toEqual([{ cell_id: "c2", item_id: "i02", empty_reason: null }]);
  });
});

describe("selectors: matched before limited", () => {
  test("one selector per distinct row condition used by a target, with and without ranges, limit = target count", () => {
    const selectors = allocationSelectors(
      curveAllocator({ id: "lv", title: "关卡曲线", description: "", curve: byKey }),
      {
        mode: "EMPTY_ONLY",
        slots: input([cell(1), cell(2), cell(3, "level", "x", false), cell(4), cell(5)], []).slots,
      },
    );
    // Targets: entries 0 (p1), 1 (p2), 3 (c2), 4 (c1); entry 2 (c1) is not a target. T = 4.
    expect(selectors).toEqual([
      {
        product: "level",
        match: [
          { attribute: "curve_key", op: "EQ", value: "p1" },
          { attribute: "width", op: "RANGE", value: { min: 10, max: 20 } },
        ],
        limit: 4,
      },
      { product: "level", match: [{ attribute: "curve_key", op: "EQ", value: "p1" }], limit: 4 },
      { product: "level", match: [{ attribute: "curve_key", op: "EQ", value: "p2" }], limit: 4 },
      { product: "level", match: [{ attribute: "curve_key", op: "EQ", value: "c2" }], limit: 4 },
      { product: "level", match: [{ attribute: "curve_key", op: "EQ", value: "c1" }], limit: 4 },
    ]);
  });

  test("grade rows select by grade; covered products without a curve read their first T; no target, no selector", () => {
    const allocator = defineAllocator({
      ...curveAllocator({ id: "cards", title: "卡曲线", description: "", curve: byGrade }),
      products: ["card", "token"],
    });
    const selectors = allocationSelectors(allocator, {
      mode: "ALL",
      slots: [
        { slot_id: "s1", cells: [cell(1, "card"), cell(2, "card"), cell(3, "token"), cell(4, "token", null, false)] },
        { slot_id: "s2", cells: [cell(5, "other")] },
      ],
    });
    expect(selectors).toEqual([
      { product: "card", grade: "common", match: [], limit: 2 },
      { product: "card", grade: "rare", match: [], limit: 2 },
      { product: "token", match: [], limit: 1 },
    ]);
  });

  test("the curve allocator carries its curve as metadata and covers the curve's product", () => {
    const allocator = curveAllocator({
      id: "lv",
      title: "关卡曲线",
      description: "按曲线",
      curve: byKey,
      default: true,
    });
    expect(allocator).toMatchObject({ id: "lv", products: ["level"], curves: [byKey], default: true });
    const out = allocator.allocate(input([cell(1)], [candidate(2, { curve_key: "p1", width: 12 })]));
    expect(out.assignments).toEqual([{ cell_id: "c1", item_id: "i02", empty_reason: null }]);
  });
});
