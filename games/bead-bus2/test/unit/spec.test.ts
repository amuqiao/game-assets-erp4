// 规格（B2-0008 §3、§5，R19、R30、R32、R37、R41）：形状 + 语义一次报全；目标只有 L2 胜率（两位小数、宽度 ≥ 2ε 或
// lo = hi），只记录的读数写进规格报错；P1 机制数量非 0 与 reject / downgrade 报未实现；预设对 17×18 统一入门覆盖
// （R39）；by_size 按叶子键整体替换；N 在「规格区间 ∩ [尺寸下限, 画作颜色数]」内由种子取，交集为空不可准入；目标点从
// [lo + ε, hi − ε] 抽 0.01 的整数倍；损失带容差、尺度与方向；缺口与步长；子流按名字确定派生。
import { describe, expect, test } from "vitest";
import { parseSpec } from "../../src/server/spec.ts";
import {
  BLIND_MAX_DEFAULT,
  checkSpec,
  DEFAULT_TOLERANCE,
  drawN,
  drawTargets,
  gameSeeds,
  gapOf,
  INTRO_17X18,
  LOSS_SCALE,
  lossOf,
  resolveSpec,
  SPEC_PRESETS,
  type SpecInput,
  STREAMS,
  sizePreset,
  specPreset,
  stepSize,
  stream,
  streamSeed,
} from "../../src/shared/index.ts";

const REGULAR = specPreset("regular");
const codes = (spec: SpecInput) => checkSpec(spec).map((p) => [p.path, p.code]);

describe("spec validation", () => {
  test("the non-mechanism presets are valid; mechanism presets are refused in P1 (mechanisms not implemented)", () => {
    for (const spec of SPEC_PRESETS) {
      const problems = checkSpec(spec).map((p) => p.code);
      if (spec.key.startsWith("teach-") || spec.key.startsWith("mixed"))
        expect(problems, spec.key).toEqual(["SPEC_MECHANISM_NOT_IMPLEMENTED"]);
      else expect(problems, spec.key).toEqual([]);
    }
    expect(SPEC_PRESETS.map((s) => s.key)).toEqual([
      "easy",
      "regular",
      "hard",
      "teach-freeze",
      "teach-mystery",
      "teach-tunnel",
      "teach-pair",
      "mixed",
      "mixed-hard",
    ]);
    expect(parseSpec(REGULAR)).toEqual({ ok: true, spec: REGULAR });
  });

  test("semantic problems are all listed at once", () => {
    const bad: SpecInput = {
      ...REGULAR,
      structure: {
        ...REGULAR.structure,
        seat_cap: 65,
        colors: [5, 3],
        layout: "zigzag",
        blind_max: -1,
        dock_slack_min: 5,
        mechanisms: { freeze: [0, 2], pair: [1, 0], mystery: [0, 0], tunnel: [0, 0] },
      },
      on_unreachable: "reject",
      targets: { l2_win_rate: [0.555, 1.2] },
      tolerance: { l2_win_rate: 0.3 },
      by_size: {
        s38x52: { structure: { seat_cap: 0, dock_slack_min: -1 }, targets: { l2_win_rate: [0.8, 0.7] } },
      },
    };
    expect(codes(bad)).toEqual([
      ["structure.seat_cap", "SPEC_OUT_OF_RANGE"],
      ["structure.colors", "SPEC_INTERVAL_ORDER"],
      ["structure.layout", "SPEC_LAYOUT_UNKNOWN"],
      ["structure.blind_max", "SPEC_OUT_OF_RANGE"],
      ["structure.dock_slack_min", "SPEC_OUT_OF_RANGE"],
      ["structure.mechanisms.pair", "SPEC_INTERVAL_ORDER"],
      ["structure.mechanisms", "SPEC_MECHANISM_NOT_IMPLEMENTED"],
      ["on_unreachable", "SPEC_POLICY_NOT_IMPLEMENTED"],
      ["targets.l2_win_rate[0]", "SPEC_NOT_CENTS"],
      ["targets.l2_win_rate[1]", "SPEC_OUT_OF_RANGE"],
      ["tolerance.l2_win_rate", "SPEC_OUT_OF_RANGE"],
      ["by_size.s38x52.structure.seat_cap", "SPEC_OUT_OF_RANGE"],
      ["by_size.s38x52.structure.dock_slack_min", "SPEC_OUT_OF_RANGE"],
      ["by_size.s38x52.targets.l2_win_rate", "SPEC_INTERVAL_ORDER"],
    ]);
    const teach: SpecInput = {
      ...REGULAR,
      structure: {
        ...REGULAR.structure,
        mechanism_use: "teach",
        mechanisms: { freeze: [1, 2], pair: [1, 1], mystery: [0, 0], tunnel: [0, 0] },
      },
    };
    expect(codes(teach)).toEqual([
      ["structure.mechanisms", "SPEC_TEACH_SHAPE"],
      ["structure.mechanisms", "SPEC_MECHANISM_NOT_IMPLEMENTED"],
    ]);
  });

  test("the interval must hold the tolerance: hi − lo ≥ 2ε or lo = hi, also with by_size values", () => {
    const at = (l2: readonly [number, number], tolerance?: number): SpecInput => ({
      ...REGULAR,
      targets: { l2_win_rate: l2 },
      ...(tolerance === undefined ? {} : { tolerance: { l2_win_rate: tolerance } }),
      by_size: {},
    });
    expect(codes(at([0.5, 0.59]))).toEqual([["targets.l2_win_rate", "SPEC_INTERVAL_NARROW"]]);
    expect(codes(at([0.5, 0.6]))).toEqual([]);
    expect(codes(at([0.5, 0.5]))).toEqual([]);
    expect(codes(at([0.5, 0.53], 0.01))).toEqual([]);
    expect(codes(at([0, 1], 0.2))).toEqual([]);
    // A size override is checked with its own interval and tolerance (falling back to the top level's).
    const sized: SpecInput = {
      ...REGULAR,
      by_size: {
        s24x28: { targets: { l2_win_rate: [0.6, 0.65] } },
        s30x32: { tolerance: { l2_win_rate: 0.15 } },
        s38x42: { targets: { l2_win_rate: [0.6, 0.65] }, tolerance: { l2_win_rate: 0.02 } },
      },
    };
    expect(codes(sized)).toEqual([
      ["by_size.s24x28.targets.l2_win_rate", "SPEC_INTERVAL_NARROW"],
      ["by_size.s30x32.targets.l2_win_rate", "SPEC_INTERVAL_NARROW"],
    ]);
  });

  test("only the L2 win rate is a target (R37): record-only readings in targets or tolerance are BEAD_BUS2_SPEC_INVALID", () => {
    const withOthers = {
      ...REGULAR,
      targets: { ...REGULAR.targets, dock_pressure: [3, 4] },
      tolerance: { critical: 1 },
      by_size: { s30x32: { targets: { fatal_share: [0.1, 0.2] } } },
    };
    const r = parseSpec(withOthers);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.problems.map((p) => [p.path, p.code])).toEqual(
      expect.arrayContaining([
        ["targets.dock_pressure", "SPEC_METRIC_RECORD_ONLY"],
        ["tolerance.critical", "SPEC_METRIC_RECORD_ONLY"],
        ["by_size.s30x32.targets.fatal_share", "SPEC_METRIC_RECORD_ONLY"],
      ]),
    );
    expect(r.problems).toHaveLength(3);
    // The shared check says the same for callers that skip the zod contract; unknown names are SPEC_METRIC_UNKNOWN.
    expect(
      codes({ ...withOthers, targets: { ...withOthers.targets, safe_share: [0, 1] } } as unknown as SpecInput),
    ).toEqual([
      ["targets.dock_pressure", "SPEC_METRIC_RECORD_ONLY"],
      ["targets.safe_share", "SPEC_METRIC_UNKNOWN"],
      ["tolerance.critical", "SPEC_METRIC_RECORD_ONLY"],
      ["by_size.s30x32.targets.fatal_share", "SPEC_METRIC_RECORD_ONLY"],
    ]);
    // The old structure field p_greedy_min is gone: it is an unknown key now.
    const old = parseSpec({ ...REGULAR, structure: { ...REGULAR.structure, p_greedy_min: 0.1 } });
    expect(old).toMatchObject({ ok: false, problems: [{ path: "structure", code: "SPEC_SHAPE" }] });
  });

  test("every preset targets only the L2 win rate and treats 17×18 as the intro level (R37, R39, R42)", () => {
    for (const spec of SPEC_PRESETS) {
      expect(Object.keys(spec.targets), spec.key).toEqual(["l2_win_rate"]);
      expect(spec.structure.blind_max, spec.key).toBe(BLIND_MAX_DEFAULT);
      expect(spec.structure.colors, spec.key).toBeNull();
      expect(resolveSpec(spec, "s17x18"), spec.key).toMatchObject({
        target: INTRO_17X18.targets?.l2_win_rate,
        dockSlackMin: INTRO_17X18.structure?.dock_slack_min,
      });
    }
    // All other sizes share one interval per spec (no per-size tiers).
    for (const size of ["s24x28", "s30x32", "s38x42", "s38x52"] as const)
      expect(resolveSpec(REGULAR, size).target).toEqual(REGULAR.targets.l2_win_rate);
  });

  test("the zod shape rejects unknown fields, wrong types and unknown sizes before the semantic check", () => {
    const r = parseSpec({ ...REGULAR, extra: 1, targets: { l2_win_rate: [0.5] }, by_size: { s99x99: {} } });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.problems.every((p) => p.code === "SPEC_SHAPE")).toBe(true);
    expect(r.problems.map((p) => p.path)).toEqual(expect.arrayContaining(["targets.l2_win_rate", "by_size", ""]));
    expect(parseSpec({ ...REGULAR, on_unreachable: "downgrade" })).toMatchObject({
      ok: false,
      problems: [{ path: "on_unreachable", code: "SPEC_POLICY_NOT_IMPLEMENTED" }],
    });
  });
});

describe("spec resolution", () => {
  test("defaults fill in: Smax and columns from the size, layout peel_round_robin, default tolerance and scale", () => {
    expect(resolveSpec(REGULAR, "s30x32")).toEqual({
      key: "regular",
      title: REGULAR.title,
      size: "s30x32",
      seatCap: sizePreset("s30x32").seatCap,
      columns: sizePreset("s30x32").columns,
      colors: null,
      layout: "peel_round_robin",
      blindMax: REGULAR.structure.blind_max,
      dockSlackMin: REGULAR.structure.dock_slack_min,
      mechanisms: REGULAR.structure.mechanisms,
      mechanismUse: "normal",
      onUnreachable: "nearest",
      target: REGULAR.targets.l2_win_rate,
      tolerance: DEFAULT_TOLERANCE,
      scale: LOSS_SCALE,
    });
  });

  test("by_size replaces whole leaf keys of that size only", () => {
    const spec: SpecInput = {
      ...REGULAR,
      structure: { ...REGULAR.structure, colors: [8, 12], dock_slack_min: 1 },
      tolerance: { l2_win_rate: 0.04 },
      by_size: {
        s38x52: {
          structure: { seat_cap: 40, colors: [14, 16], dock_slack_min: 0 },
          targets: { l2_win_rate: [0.3, 0.6] },
          tolerance: { l2_win_rate: 0.1 },
        },
      },
    };
    expect(resolveSpec(spec, "s38x52")).toMatchObject({
      seatCap: 40,
      columns: 5,
      colors: [14, 16],
      dockSlackMin: 0,
      target: [0.3, 0.6],
      tolerance: 0.1,
    });
    expect(resolveSpec(spec, "s38x42")).toMatchObject({
      seatCap: 40,
      colors: [8, 12],
      dockSlackMin: 1,
      target: REGULAR.targets.l2_win_rate,
      tolerance: 0.04,
    });
  });
});

describe("draws", () => {
  test("N: no merge by default (R44); a spec color range draws N once in spec ∩ [size floor, artwork colours]", () => {
    const spec = resolveSpec({ ...REGULAR, structure: { ...REGULAR.structure, colors: [12, 15] } }, "s30x32");
    const seen = new Set<number>();
    for (let seed = 0n; seed < 64n; seed++) {
      const r = drawN(spec, 14, seed);
      if (!r.ok) throw new Error(r.detail);
      expect(r.range).toEqual([12, 14]);
      seen.add(r.n);
    }
    expect([...seen].sort()).toEqual([12, 13, 14]);
    expect(drawN(spec, 11, 1n)).toEqual({
      ok: false,
      range: [12, 11],
      detail: "画作 11 色，规格要求至少 12 色（只能往下合并、不能补色）",
    });
    // No spec interval: N is the artwork's own count, whatever the seed (R44).
    const open = resolveSpec(REGULAR, "s30x32");
    for (const seed of [1n, 9n, 77n]) expect(drawN(open, 14, seed)).toEqual({ ok: true, n: 14, range: [14, 14] });
    expect(drawN(resolveSpec(REGULAR, "s17x18"), 3, 9n)).toEqual({ ok: true, n: 3, range: [3, 3] });
    expect(drawN(open, 11, 1n)).toEqual({
      ok: false,
      range: [12, 11],
      detail: "画作 11 色，低于该尺寸的颜色下限 12（只能往下合并、不能补色）",
    });
    // lo = hi pins N.
    const pinned = resolveSpec({ ...REGULAR, structure: { ...REGULAR.structure, colors: [13, 13] } }, "s30x32");
    expect(drawN(pinned, 16, 3n)).toMatchObject({ ok: true, n: 13 });
  });

  test("the target point is a multiple of 0.01 in [lo + ε, hi − ε]; lo = hi pins it", () => {
    const at = (l2: readonly [number, number], tolerance = 0.05) =>
      resolveSpec({ ...REGULAR, targets: { l2_win_rate: l2 }, tolerance: { l2_win_rate: tolerance } }, "s24x28");
    const spec = at([0.5, 0.75]);
    const seen = new Set<number>();
    for (let seed = 0n; seed < 300n; seed++) {
      const t = drawTargets(spec, seed).l2_win_rate;
      expect(Math.round(t * 100) / 100).toBe(t);
      expect(t).toBeGreaterThanOrEqual(0.55);
      expect(t).toBeLessThanOrEqual(0.7);
      seen.add(t);
    }
    expect(seen.size).toBe(16);
    expect(drawTargets(spec, 42n)).toEqual(drawTargets(spec, 42n));
    expect(drawTargets(at([0.6, 0.6]), 1n)).toEqual({ l2_win_rate: 0.6 });
    // Exactly 2ε wide: the only point is the middle.
    expect(drawTargets(at([0.5, 0.6]), 5n)).toEqual({ l2_win_rate: 0.55 });
    expect(drawTargets(at([0.9, 1], 0.05), 3n)).toEqual({ l2_win_rate: 0.95 });
  });

  test("sub-streams are named per B2-0007 §7 and derived deterministically", () => {
    expect(streamSeed(7n, "n")).toBe(streamSeed(7n, "n"));
    expect(streamSeed(7n, "n")).not.toBe(streamSeed(7n, "target:l2_win_rate"));
    const cand = STREAMS.candidate(7n, 3);
    expect(cand).toBe(streamSeed(7n, "cand:3"));
    expect(STREAMS.layout(cand, 2).next()).toBe(stream(cand, "start:2:layout").next());
    expect(STREAMS.ops(cand, 2).next()).toBe(stream(cand, "start:2:ops").next());
    expect(STREAMS.mech(cand, 2).next()).toBe(stream(cand, "start:2:mech").next());
    expect(STREAMS.layout(cand, 2, 1).next()).toBe(stream(cand, "start:2:layout#1").next());
    expect(STREAMS.n(7n).next()).toBe(stream(7n, "n").next());
    expect(STREAMS.target(7n, "l2_win_rate").next()).toBe(stream(7n, "target:l2_win_rate").next());
    // Game streams: the 32-bit seed of game g is the high half of `<kind>:<g>`'s first output.
    const play = gameSeeds(cand, "play", 3, 64);
    expect(play[1]).toBe(stream(cand, "play:65").nextUint32());
    expect(gameSeeds(cand, "measure", 2)[0]).toBe(stream(cand, "measure:0").nextUint32());
    expect(gameSeeds(cand, "deep", 2)[1]).toBe(stream(cand, "deep:1").nextUint32());
    expect(() => streamSeed(-1n, "n")).toThrow(RangeError);
  });
});

describe("loss", () => {
  const spec = { tolerance: 0.05, scale: 0.1 };

  test("d = max(0, |p̂ − t| − ε) / s with direction (p̂ > t easy, p̂ < t hard); hit ⇔ L = 0", () => {
    expect(lossOf(0.9, 0.6, spec)).toEqual({ loss: 2.5, value: 0.9, target: 0.6, direction: "easy", hit: false });
    expect(lossOf(0.3, 0.6, spec)).toMatchObject({ loss: 2.5, direction: "hard", hit: false });
    expect(lossOf(0.64, 0.6, spec)).toMatchObject({ loss: 0, direction: "on", hit: true });
    expect(lossOf(0.55, 0.6, spec)).toMatchObject({ loss: 0, hit: true });
    expect(lossOf(0.66, 0.6, spec).loss).toBeCloseTo(0.1, 9);
  });

  test("gap g = min(1, L ÷ L_base) and step k = clamp(⌈g·k_max⌉, 1, k_max)", () => {
    expect(gapOf(3, 12)).toBe(0.25);
    expect(gapOf(20, 12)).toBe(1);
    expect(gapOf(5, 0)).toBe(0);
    expect(stepSize(0.25, 3)).toBe(1);
    expect(stepSize(0.5, 3)).toBe(2);
    expect(stepSize(1, 3)).toBe(3);
    expect(stepSize(0, 3)).toBe(1);
  });
});
