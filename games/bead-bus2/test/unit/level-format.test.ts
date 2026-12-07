// 关卡格式 `bead-bus2-level@2` 的读取器（B2-0003 §2）：严格读取一次报全，结构无误后查合法性（含机制 H1），再按 5 个
// 车位重放见证，不赢即拒收并指出第几步与原因；带机制字段的关卡在 P1 报「机制尚未实现」；规范 JSON 同一关卡同一字节；
// ★ 属性由原件推出。
import { describe, expect, test } from "vitest";
import { Car } from "../../src/server/job-schemas.ts";
import {
  type LevelProblem,
  l2StepError,
  levelFacts,
  levelJson,
  productionAttributes,
  readLevel,
  readLevelText,
  solve,
} from "../../src/shared/index.ts";
import { PALETTE } from "../../src/shared/palette.ts";
import { asLevel, coreOf, level, levelValue, TEST_PALETTE } from "./support/levels.ts";

const THREE_LAYERS = level(["c", "b", "a", "c", "b", "a"], [["a2"], ["b2"], ["c2"]]);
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
/** 原件的值，车按给定的对象写（可带机制字段）。 */
const withColumns = (rows: readonly string[], columns: readonly (readonly object[])[], witness: readonly number[]) => {
  const base = levelValue(level(rows, [["a1"]]), witness);
  return { ...base, columns };
};

describe("readLevel", () => {
  test("a valid level reads back as the level, and its canonical JSON round-trips byte for byte", () => {
    expect(GOOD.format).toBe("bead-bus2-level@2");
    const r = read(GOOD);
    expect(r).toEqual({ ok: true, level: asLevel(THREE_LAYERS, GOOD.witness as number[]) });
    if (!r.ok) return;
    const text = levelJson(r.level);
    expect(text).toBe(JSON.stringify(GOOD));
    const again = readLevelText(text, TEST_PALETTE);
    expect(again.ok && levelJson(again.level)).toBe(text);
  });

  test("every key of the 51-colour palette (a–z, A–Y) is a palette key and a car colour", () => {
    const upper = JSON.parse(
      JSON.stringify(GOOD)
        .replaceAll('"a"', '"A"')
        .replaceAll(/"rows":\[[^\]]*\]/g, (m) => m.replaceAll("a", "A")),
    );
    expect(read(upper).ok).toBe(true);
    for (const { key } of PALETTE) expect(Car.safeParse({ color: key, seats: 3 }).success).toBe(true);
  });

  test("@1 is not read (R34) and wait_capacity is an unknown field", () => {
    expect(codes(problemsOf({ ...GOOD, format: "bead-bus2-level@1", wait_capacity: 4 }))).toEqual([
      ["wait_capacity", "FIELD_UNKNOWN"],
      ["format", "FORMAT_UNKNOWN"],
    ]);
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
        width: 65,
        palette: {
          a: "#ffffff",
          b: (art.palette as Record<string, string>).b,
          c: "red",
          d: (art.palette as Record<string, string>).b,
        },
        rows: ["a", "b", "x", "c", "b"],
        extra: 1,
      },
      columns: [[{ color: "a", seats: 65 }], [{ color: "q", seats: 2 }], [], [], [], [], [{ color: "a", seats: 1 }]],
      level_seed: "18446744073709551616",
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
      ["columns", "OUT_OF_RANGE"],
      ["columns[0][0].seats", "OUT_OF_RANGE"],
      ["columns[1][0].color", "COLOR_UNKNOWN"],
      ["columns[2]", "COLUMN_EMPTY"],
      ["columns[3]", "COLUMN_EMPTY"],
      ["columns[4]", "COLUMN_EMPTY"],
      ["columns[5]", "COLUMN_EMPTY"],
      ["level_seed", "TYPE_INVALID"],
      ["witness[1]", "TYPE_INVALID"],
      ["witness[2]", "OUT_OF_RANGE"],
    ]);
    const missing = problemsOf({ format: "bead-bus2-level@2", artwork: { width: 1 } });
    expect(codes(missing)).toEqual([
      ["columns", "FIELD_MISSING"],
      ["level_seed", "FIELD_MISSING"],
      ["witness", "FIELD_MISSING"],
      ["artwork.height", "FIELD_MISSING"],
      ["artwork.palette", "FIELD_MISSING"],
      ["artwork.rows", "FIELD_MISSING"],
    ]);
    expect(problemsOf([])[0]?.code).toBe("TYPE_INVALID");
  });

  test("the reading range is side 1–64, seats 1–64, columns 1–6", () => {
    const wide = level(["a".repeat(64)], [["a64"]]);
    expect(read(levelValue(wide, [0])).ok).toBe(true);
    expect(codes(problemsOf({ ...levelValue(wide, [0]), columns: [[{ color: "a", seats: 0 }]] }))).toEqual([
      ["columns[0][0].seats", "OUT_OF_RANGE"],
    ]);
  });

  test("mechanism fields are read: one per car, right types, pair labels on exactly two cars", () => {
    const value = withColumns(
      ["abc", "abc"],
      [
        [
          { color: "a", seats: 1, freeze: 2, mystery: true },
          { color: "a", seats: 1, freeze: 0 },
        ],
        [
          { color: "b", seats: 1, mystery: false },
          { color: "b", seats: 1, pair: "AB" },
        ],
        [
          { color: "c", seats: 1, pair: "p" },
          { color: "c", seats: 1, tunnel: 1.5 },
        ],
      ],
      [0],
    );
    expect(codes(problemsOf(value))).toEqual([
      ["columns[0][0]", "MECHANISM_MULTIPLE"],
      ["columns[0][1].freeze", "OUT_OF_RANGE"],
      ["columns[1][0].mystery", "TYPE_INVALID"],
      ["columns[1][1].pair", "TYPE_INVALID"],
      ["columns[2][1].tunnel", "TYPE_INVALID"],
    ]);
    const lonely = withColumns(["ab"], [[{ color: "a", seats: 1, pair: "p" }], [{ color: "b", seats: 1 }]], [0, 1]);
    expect(problemsOf(lonely)).toEqual([
      { path: "columns[0][0].pair", code: "PAIR_LABEL", message: "双车标签 p 有 1 辆车，应恰好 2 辆" },
    ]);
  });

  test("mechanism legality: pairs adjacent and acyclic; tunnels within 1 ≤ T ≤ n_col − p and covering no mechanism", () => {
    const apart = withColumns(
      ["aab"],
      [[{ color: "a", seats: 1, pair: "p" }], [{ color: "b", seats: 1 }], [{ color: "a", seats: 1, pair: "p" }]],
      [0, 1],
    );
    expect(codes(problemsOf(apart))).toEqual([["columns[2][0].pair", "PAIR_NOT_ADJACENT"]]);
    // Column 0 puts x before y (y waits for x); column 1 puts y before x (x waits for y): deadlock.
    const cycle = withColumns(
      ["abab"],
      [
        [
          { color: "a", seats: 1, pair: "x" },
          { color: "b", seats: 1, pair: "y" },
        ],
        [
          { color: "b", seats: 1, pair: "y" },
          { color: "a", seats: 1, pair: "x" },
        ],
      ],
      [0, 0],
    );
    expect(problemsOf(cycle)).toEqual([
      {
        path: "columns",
        code: "PAIR_CYCLE",
        message: "双车依赖成环（x、y）：同列前后次序让它们互相等待，永远发不出",
      },
    ]);
    const tunnels = withColumns(
      ["abc", "abc"],
      [
        [
          { color: "a", seats: 1, tunnel: 1 },
          { color: "a", seats: 1 },
        ],
        [
          { color: "b", seats: 1 },
          { color: "b", seats: 1, tunnel: 2 },
        ],
        [
          { color: "c", seats: 1 },
          { color: "c", seats: 1, tunnel: 1 },
        ],
      ],
      [0, 0, 1, 1, 2, 2],
    );
    expect(problemsOf(tunnels)).toEqual([
      { path: "columns[0][0].tunnel", code: "TUNNEL_RANGE", message: "隧道车不能在第一排（第 1 列第 1 辆）" },
      {
        path: "columns[1][1].tunnel",
        code: "TUNNEL_RANGE",
        message: "隧道数字 2 应在 1–1 之间（它前面有 1 辆车、本列共 2 辆）",
      },
    ]);
    // A mask over cars 2–3 of column 0 may not cover a mechanism (P2-2); car 4 is past the mask.
    const covered = withColumns(
      ["aaaa"],
      [
        [
          { color: "a", seats: 1 },
          { color: "a", seats: 1, tunnel: 2 },
          { color: "a", seats: 1, mystery: true },
          { color: "a", seats: 1, freeze: 1 },
        ],
      ],
      [0, 0, 0, 0],
    );
    expect(problemsOf(covered)).toEqual([
      {
        path: "columns[0][2].mystery",
        code: "TUNNEL_COVERS_MECHANISM",
        message: "第 1 列第 3 辆车在隧道遮挡范围内（第 2–3 辆），不能带机制",
      },
    ]);
  });

  test("a pair is one witness step from either of its columns; frozen and unready pairs are refused with their reason", () => {
    const pairCars = (freeze?: number) => [
      [
        { color: "a", seats: 1, pair: "x" },
        freeze === undefined ? { color: "b", seats: 1 } : { color: "b", seats: 1, freeze },
      ],
      [
        { color: "a", seats: 1, pair: "x" },
        { color: "b", seats: 1 },
      ],
    ];
    const paired = withColumns(["aabb"], pairCars(), [0, 0, 1]);
    expect(read(paired).ok).toBe(true);
    expect(read({ ...paired, witness: [1, 0, 1] }).ok).toBe(true);
    // The witness counts one group per pair: 4 cars, 1 pair → 3 steps.
    expect(problemsOf({ ...paired, witness: [0, 0, 1, 1] })).toEqual([
      { path: "witness", code: "WITNESS_LENGTH", message: "见证有 4 步，应等于发车组数 3（4 辆车、1 对双车）" },
    ]);
    // A freeze of 3 behind the pair: the pair counts 2, so column 0's second car is still frozen at step 2.
    const frozen = withColumns(["aabb"], pairCars(3), [0, 0, 1]);
    expect(problemsOf(frozen)).toEqual([
      {
        path: "witness[1]",
        code: "WITNESS_NOT_DISPATCHABLE",
        message: "见证第 2 步：第 1 列队首冰冻车还要发 1 辆才解冻（已发 2 辆）",
        detail: "FROZEN",
      },
    ]);
    expect(read({ ...frozen, witness: [0, 1, 0] }).ok).toBe(true);
    // The pair's other car is behind a plain car: not at its front yet.
    const late = withColumns(
      ["aabb"],
      [
        [
          { color: "a", seats: 1, pair: "x" },
          { color: "b", seats: 1 },
        ],
        [
          { color: "b", seats: 1 },
          { color: "a", seats: 1, pair: "x" },
        ],
      ],
      [0, 1, 0],
    );
    expect(problemsOf(late)).toEqual([
      {
        path: "witness[0]",
        code: "WITNESS_NOT_DISPATCHABLE",
        message: "见证第 1 步：第 1 列队首双车的另一辆不在第 2 列队首",
        detail: "PAIR_NOT_READY",
      },
    ]);
  });

  test("legality problems are all listed: conservation per colour and witness length", () => {
    const lv = level(["ab", "aa"], [["a2", "b1"], ["a2"]]);
    expect(problemsOf(levelValue(lv, [0]))).toEqual([
      { path: "artwork.palette.a", code: "BEADS_SEATS_MISMATCH", message: "颜色 a：珠子 3 颗，座位合计 4（差 1）" },
      { path: "witness", code: "WITNESS_LENGTH", message: "见证有 1 步，应等于发车组数 3（3 辆车、0 对双车）" },
    ]);
  });

  test("the witness replays under five docks; a refused step is named with its reason", () => {
    expect(GOOD.witness).toEqual([0, 1, 2]);
    expect(problemsOf({ ...GOOD, witness: [0, 0, 1] })).toEqual([
      {
        path: "witness[1]",
        code: "WITNESS_NOT_DISPATCHABLE",
        message: "见证第 2 步：第 1 列已经没有车",
        detail: "COLUMN_EMPTY",
      },
    ]);
    expect(codes(problemsOf({ ...GOOD, witness: [0, 1, 4] }))).toEqual([["witness[2]", "WITNESS_COLUMN"]]);
    // Six single-seat cars, one colour per row; only the bottom colour g can leave first. Sending a–e first parks five
    // cars that cannot board: the sixth finds no dock. Sending them bottom-up wins.
    const stack = level(["a", "b", "c", "d", "e", "g"], [["a1"], ["b1"], ["c1"], ["d1"], ["e1"], ["g1"]]);
    expect(read(levelValue(stack, [5, 4, 3, 2, 1, 0])).ok).toBe(true);
    expect(problemsOf(levelValue(stack, [0, 1, 2, 3, 4, 5]))).toEqual([
      {
        path: "witness[5]",
        code: "WITNESS_NOT_DISPATCHABLE",
        message: "见证第 6 步：第 6 列空车位不够（5 个车位停着 5 辆未坐满的车，要 1 个）",
        detail: "NO_DOCK",
      },
    ]);
  });
});

describe("level attributes", () => {
  test("★ facts come from the original: quantities, mechanism counts, teach_ok, base_blind along the witness", () => {
    const r = read(GOOD);
    if (!r.ok) throw new Error("GOOD must read");
    expect(levelFacts(r.level)).toEqual({
      size: "custom",
      width: 1,
      height: 6,
      beads: 6,
      colors: 3,
      cars: 3,
      steps: 3,
      columns: 3,
      mech_freeze: 0,
      mech_pair: 0,
      mech_mystery: 0,
      mech_tunnel: 0,
      mech_kinds: 0,
      mech_total: 0,
      mechanisms: [],
      teach_ok: false,
      base_blind: 0,
    });
  });

  test("base_blind counts the steps whose first two rows hold no car with a bead that can leave", () => {
    // One column a, b, c over a painting where only c (bottom) can leave. Step 1: the front rows show a and b, neither
    // can board → blind. Step 2 shows b and c → c can board. Step 3 sends c, which frees b and then a.
    const hidden = level(["a", "b", "c"], [["a1", "b1", "c1"]]);
    const h = read(levelValue(hidden, [0, 0, 0]));
    if (!h.ok) throw new Error(JSON.stringify(h.problems));
    expect(levelFacts(h.level).base_blind).toBe(1);
  });

  test("production attributes carry what the original cannot prove", () => {
    expect(
      productionAttributes({
        colorsSource: 7,
        seatCap: 24,
      }),
    ).toEqual({
      colors_source: 7,
      seat_cap: 24,
    });
    // 报告的每步失误率由 L2 和决策点数计算；决策点数为零或未知时没有读数。
    expect(l2StepError(0.81, 2)).toBeCloseTo(0.1, 12);
    expect(l2StepError(0.5, 0)).toBeNull();
    expect(l2StepError(0.5, null)).toBeNull();
  });
});
