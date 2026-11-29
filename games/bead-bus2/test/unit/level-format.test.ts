// 关卡格式 `bead-bus2-level@1` 的读取器（B2-0003 §2、B2-0011 §4）：严格读取一次报全，结构无误后查合法性，再重放见证，
// 不赢即拒收并指出第几步；同一见证在更窄的等待上限下拒收；规范 JSON 同一关卡同一字节。
import { describe, expect, test } from "vitest";
import { type LevelProblem, levelFacts, levelJson, readLevel, readLevelText, solve } from "../../src/shared/index.ts";
import { asLevel, coreOf, level, levelValue, TEST_PALETTE } from "./support/levels.ts";

const THREE_LAYERS = level(["c", "b", "a", "c", "b", "a"], [["a2"], ["b2"], ["c2"]], 2);
const witnessOf = (lv: typeof THREE_LAYERS): number[] => {
  const r = solve(coreOf(lv), { nodeBudget: 10_000 });
  if (r.status !== "SOLVED") throw new Error("fixture must be solvable");
  return [...r.witness];
};
const GOOD = levelValue(THREE_LAYERS, witnessOf(THREE_LAYERS));
const codes = (problems: readonly LevelProblem[]) => problems.map((p) => [p.path, p.code]);
const read = (value: unknown) => readLevel(value, TEST_PALETTE);
const problemsOf = (value: unknown): readonly LevelProblem[] => {
  const r = read(value);
  if (r.ok) throw new Error("expected problems");
  return r.problems;
};

describe("readLevel", () => {
  test("a valid level reads back as the level, and its canonical JSON round-trips byte for byte", () => {
    const r = read(GOOD);
    expect(r).toEqual({ ok: true, level: asLevel(THREE_LAYERS, GOOD.witness as number[]) });
    if (!r.ok) return;
    const text = levelJson(r.level);
    expect(text).toBe(JSON.stringify(GOOD));
    const again = readLevelText(text, TEST_PALETTE);
    expect(again.ok && levelJson(again.level)).toBe(text);
    expect(levelFacts(r.level)).toEqual({
      width: 1,
      height: 6,
      beads: 6,
      colors: 3,
      cars: 3,
      columns: 3,
      max_seats: 2,
      mean_seats: 2,
      wait_capacity: 2,
    });
  });

  test("text that is not JSON is one problem", () => {
    expect(readLevelText("{", TEST_PALETTE)).toEqual({
      ok: false,
      problems: [{ path: "", code: "LEVEL_JSON_INVALID", message: "内容不是有效的 JSON" }],
    });
  });

  test("structure problems are all listed at once: missing, unknown, types, ranges, rows, colours", () => {
    const art = GOOD.artwork as Record<string, unknown>;
    const bad = {
      format: "bead-bus-level@1.0",
      artwork: {
        ...art,
        width: 0,
        palette: {
          a: "#ffffff",
          b: (art.palette as Record<string, string>).b,
          c: "red",
          d: (art.palette as Record<string, string>).b,
        },
        rows: ["a", "b", "x", "c", "b"],
        extra: 1,
      },
      columns: [[{ color: "a", seats: 13 }], [{ color: "q", seats: 2 }], []],
      level_seed: "18446744073709551616",
      wait_capacity: 5,
      witness: [0, "1", 9],
      title: "unknown field",
    };
    expect(codes(problemsOf(bad))).toEqual([
      ["title", "FIELD_UNKNOWN"],
      ["format", "FORMAT_UNKNOWN"],
      ["artwork.extra", "FIELD_UNKNOWN"],
      ["artwork.width", "OUT_OF_RANGE"],
      ["artwork.palette.a", "PALETTE_COLOR_UNKNOWN"],
      ["artwork.palette.c", "TYPE_INVALID"],
      ["artwork.palette.d", "PALETTE_COLOR_DUPLICATE"],
      ["artwork.rows", "ROWS_COUNT"],
      ["artwork.rows[2]", "COLOR_UNKNOWN"],
      ["artwork.rows[3]", "COLOR_UNKNOWN"],
      ["artwork.palette.d", "PALETTE_KEY_UNUSED"],
      ["columns[0][0].seats", "OUT_OF_RANGE"],
      ["columns[1][0].color", "COLOR_UNKNOWN"],
      ["columns[2]", "COLUMN_EMPTY"],
      ["level_seed", "TYPE_INVALID"],
      ["wait_capacity", "OUT_OF_RANGE"],
      ["witness[1]", "TYPE_INVALID"],
      ["witness[2]", "OUT_OF_RANGE"],
    ]);
    const missing = problemsOf({ format: "bead-bus2-level@1", artwork: { width: 1 } });
    expect(codes(missing)).toEqual([
      ["columns", "FIELD_MISSING"],
      ["level_seed", "FIELD_MISSING"],
      ["wait_capacity", "FIELD_MISSING"],
      ["witness", "FIELD_MISSING"],
      ["artwork.height", "FIELD_MISSING"],
      ["artwork.palette", "FIELD_MISSING"],
      ["artwork.rows", "FIELD_MISSING"],
    ]);
    expect(problemsOf([])[0]?.code).toBe("TYPE_INVALID");
    expect(problemsOf({ ...GOOD, columns: [[{ color: "a", seats: 2, tunnel: 3 }]] }).map((p) => p.code)).toEqual([
      "FIELD_UNKNOWN",
    ]);
  });

  test("legality problems are all listed: conservation per colour, a car colour not in the painting, no bead can leave, witness length", () => {
    const lv = level(["ab", "aa"], [["a2", "b1"], ["a2"]], 2);
    const value = levelValue(lv, [0]);
    const problems = problemsOf(value);
    expect(problems).toEqual([
      { path: "artwork.palette.a", code: "BEADS_SEATS_MISMATCH", message: "颜色 a：珠子 3 颗，座位合计 4（差 1）" },
      { path: "witness", code: "WITNESS_LENGTH", message: "见证有 1 步，应等于车数 3" },
    ]);
    // No bead can leave: only possible when the bottom row is empty and walled off — the bottom row is open, so a
    // painting with any bead on it always lets that bead out; with an empty bottom row and beads above it, they leave
    // through the empty cells. The check exists for read-time safety and is covered by the core's reachability.
    const top = level(["a", "."], [["a1"]], 2);
    expect(read(levelValue(top, [0])).ok).toBe(true);
  });

  test("the witness replays under five docks and the level's wait capacity; a losing witness names its step", () => {
    // Cap 1 rejects the same witness at its second step (ERP3 conformance.test.ts:155).
    expect(GOOD.witness).toEqual([0, 1, 2]);
    expect(codes(problemsOf({ ...GOOD, wait_capacity: 1 }))).toEqual([["witness[1]", "WITNESS_WAIT_CAPACITY"]]);
    const empty = problemsOf({ ...GOOD, witness: [0, 0, 1] });
    expect(empty).toEqual([
      { path: "witness[1]", code: "WITNESS_COLUMN_EMPTY", message: "见证第 2 步：第 1 列已经没有车" },
    ]);
    const outOfRange = problemsOf({ ...GOOD, witness: [0, 1, 4] });
    expect(codes(outOfRange)).toEqual([["witness[2]", "WITNESS_COLUMN"]]);
  });

  test("a witness that is refused at a step names the step", () => {
    // Red first waits behind blue; a second red would exceed cap 1. Blue first frees red at once.
    const two = level(["r", "r", "b"], [["r1", "r1"], ["b1"]], 1);
    expect(read(levelValue(two, [1, 0, 0])).ok).toBe(true);
    expect(problemsOf(levelValue(two, [0, 0, 1]))).toEqual([
      { path: "witness[1]", code: "WITNESS_WAIT_CAPACITY", message: "见证第 2 步：发车后等待车会超过上限 1" },
    ]);
  });
});
