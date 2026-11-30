// 规格（B2-0008 §3、§5，R19、R30、R32）：形状 + 语义一次报全；P1 机制数量非 0 与 reject / downgrade 报未实现；
// by_size 按叶子键整体替换；N 在「规格区间 ∩ [尺寸下限, 画作颜色数]」内由种子取，交集为空不可准入；目标点整数抽
// 整数、安全占比抽千分位；损失带容差、尺度、权重与方向；缺口与步长；子流按名字确定派生。
import { describe, expect, test } from "vitest";
import { parseSpec } from "../../src/server/spec.ts";
import {
  checkSpec,
  drawN,
  drawTargets,
  gapOf,
  lossOf,
  resolveSpec,
  SPEC_PRESETS,
  type SpecInput,
  STREAMS,
  specPreset,
  stepSize,
  stream,
  streamSeed,
} from "../../src/shared/index.ts";

const DOCK4 = specPreset("dock4");
const codes = (spec: SpecInput) => checkSpec(spec).map((p) => [p.path, p.code]);

describe("spec validation", () => {
  test("the non-mechanism presets are valid; mechanism presets are refused in P1 (mechanisms not implemented)", () => {
    for (const spec of SPEC_PRESETS) {
      const problems = checkSpec(spec).map((p) => p.code);
      if (spec.key.startsWith("teach-") || spec.key.startsWith("mixed"))
        expect(problems).toContain("SPEC_MECHANISM_NOT_IMPLEMENTED");
      else expect(problems, spec.key).toEqual([]);
    }
    expect(parseSpec(DOCK4)).toEqual({ ok: true, spec: DOCK4 });
  });

  test("semantic problems are all listed at once", () => {
    const bad: SpecInput = {
      ...DOCK4,
      structure: {
        ...DOCK4.structure,
        seat_cap: 65,
        colors: [5, 3],
        layout: "zigzag",
        blind_max: -1,
        mechanisms: { freeze: [0, 2], pair: [1, 0], mystery: [0, 0], tunnel: [0, 0] },
      },
      on_unreachable: "reject",
      targets: { dock_pressure: [0, 6], safe_share: [0.7, 0.4], critical: [1.5, 3] },
      tolerance: { safe_share: -0.1 },
      weights: { critical: -1 },
      by_size: { s38x52: { structure: { seat_cap: 0 }, targets: { dock_pressure: [3, 9] } } },
    };
    expect(codes(bad)).toEqual([
      ["structure.seat_cap", "SPEC_OUT_OF_RANGE"],
      ["structure.colors", "SPEC_INTERVAL_ORDER"],
      ["structure.layout", "SPEC_LAYOUT_UNKNOWN"],
      ["structure.blind_max", "SPEC_OUT_OF_RANGE"],
      ["structure.mechanisms.pair", "SPEC_INTERVAL_ORDER"],
      ["structure.mechanisms", "SPEC_MECHANISM_NOT_IMPLEMENTED"],
      ["on_unreachable", "SPEC_POLICY_NOT_IMPLEMENTED"],
      ["targets.dock_pressure[0]", "SPEC_OUT_OF_RANGE"],
      ["targets.dock_pressure[1]", "SPEC_OUT_OF_RANGE"],
      ["targets.safe_share", "SPEC_INTERVAL_ORDER"],
      ["targets.critical[0]", "SPEC_NOT_INTEGER"],
      ["tolerance.safe_share", "SPEC_OUT_OF_RANGE"],
      ["weights.critical", "SPEC_OUT_OF_RANGE"],
      ["by_size.s38x52.structure.seat_cap", "SPEC_OUT_OF_RANGE"],
      ["by_size.s38x52.targets.dock_pressure[1]", "SPEC_OUT_OF_RANGE"],
    ]);
    const teach: SpecInput = {
      ...DOCK4,
      structure: {
        ...DOCK4.structure,
        mechanism_use: "teach",
        mechanisms: { freeze: [1, 2], pair: [1, 1], mystery: [0, 0], tunnel: [0, 0] },
      },
    };
    expect(codes(teach)).toEqual([
      ["structure.mechanisms", "SPEC_TEACH_SHAPE"],
      ["structure.mechanisms", "SPEC_MECHANISM_NOT_IMPLEMENTED"],
    ]);
  });

  test("the zod shape rejects unknown fields, wrong types and unknown sizes before the semantic check", () => {
    const r = parseSpec({ ...DOCK4, extra: 1, targets: { dock_pressure: [4] }, by_size: { s99x99: {} } });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.problems.every((p) => p.code === "SPEC_SHAPE")).toBe(true);
    expect(r.problems.map((p) => p.path)).toEqual(expect.arrayContaining(["targets.dock_pressure", "by_size", ""]));
    expect(parseSpec({ ...DOCK4, on_unreachable: "downgrade" })).toMatchObject({
      ok: false,
      problems: [{ path: "on_unreachable", code: "SPEC_POLICY_NOT_IMPLEMENTED" }],
    });
  });
});

describe("spec resolution", () => {
  test("defaults fill in: Smax and columns from the size, layout peel_round_robin, tolerance, weights 1, scales", () => {
    const r = resolveSpec(DOCK4, "s30x32");
    expect(r).toMatchObject({
      size: "s30x32",
      seatCap: 32,
      columns: 4,
      colors: null,
      layout: "peel_round_robin",
      blindMax: null,
      onUnreachable: "nearest",
      targets: { dock_pressure: [4, 4], safe_share: [0.4, 0.7], critical: [3, 8] },
      tolerance: { dock_pressure: 0, safe_share: 0.05, critical: 0 },
      weights: { dock_pressure: 2, safe_share: 1, critical: 1 },
      scales: { dock_pressure: 1, safe_share: 0.1, critical: 2 },
    });
  });

  test("by_size replaces whole leaf keys of that size only", () => {
    const spec: SpecInput = {
      ...DOCK4,
      structure: { ...DOCK4.structure, colors: [8, 12] },
      tolerance: { critical: 1 },
      by_size: {
        s38x52: {
          structure: { seat_cap: 40, colors: [14, 16] },
          targets: { critical: [5, 14] },
          tolerance: { critical: 2 },
        },
      },
    };
    expect(resolveSpec(spec, "s38x52")).toMatchObject({
      seatCap: 40,
      columns: 5,
      colors: [14, 16],
      targets: { dock_pressure: [4, 4], safe_share: [0.4, 0.7], critical: [5, 14] },
      tolerance: { dock_pressure: 0, safe_share: 0.05, critical: 2 },
    });
    expect(resolveSpec(spec, "s38x42")).toMatchObject({ seatCap: 40, colors: [8, 12], targets: { critical: [3, 8] } });
  });
});

describe("draws", () => {
  test("N is drawn once in spec ∩ [size floor, artwork colours]; an empty intersection is not admitted", () => {
    const spec = resolveSpec({ ...DOCK4, structure: { ...DOCK4.structure, colors: [6, 9] } }, "s30x32");
    const seen = new Set<number>();
    for (let seed = 0n; seed < 64n; seed++) {
      const r = drawN(spec, 8, seed);
      if (!r.ok) throw new Error(r.detail);
      expect(r.range).toEqual([6, 8]);
      seen.add(r.n);
    }
    expect([...seen].sort()).toEqual([6, 7, 8]);
    expect(drawN(spec, 5, 1n)).toEqual({
      ok: false,
      range: [6, 5],
      detail: "画作 5 色，规格要求至少 6 色（只能往下合并、不能补色）",
    });
    // No spec interval: N lies in [size floor, artwork colours].
    const open = resolveSpec(DOCK4, "s17x18");
    const r = drawN(open, 3, 9n);
    expect(r.ok && r.range).toEqual([2, 3]);
    // lo = hi pins N.
    const pinned = resolveSpec({ ...DOCK4, structure: { ...DOCK4.structure, colors: [7, 7] } }, "s30x32");
    expect(drawN(pinned, 12, 3n)).toMatchObject({ ok: true, n: 7 });
  });

  test("targets: integers for dock pressure and critical, thousandths for safe share; lo = hi pins the point", () => {
    const spec = resolveSpec(DOCK4, "s24x28");
    const shares = new Set<number>();
    for (let seed = 0n; seed < 200n; seed++) {
      const t = drawTargets(spec, seed);
      expect(t.dock_pressure).toBe(4);
      expect(Number.isInteger(t.critical)).toBe(true);
      expect(t.critical).toBeGreaterThanOrEqual(3);
      expect(t.critical).toBeLessThanOrEqual(8);
      const share = t.safe_share as number;
      expect(share).toBeGreaterThanOrEqual(0.4);
      expect(share).toBeLessThanOrEqual(0.7);
      expect(Math.round(share * 1000)).toBeCloseTo(share * 1000, 9);
      shares.add(share);
    }
    expect(shares.size).toBeGreaterThan(100);
    expect(drawTargets(spec, 42n)).toEqual(drawTargets(spec, 42n));
    expect(drawTargets(resolveSpec({ ...DOCK4, targets: { critical: [2, 6] } }, "s24x28"), 1n)).toEqual({
      critical: expect.any(Number),
    });
  });

  test("sub-streams are named per B2-0007 §7 and derived deterministically", () => {
    expect(streamSeed(7n, "n")).toBe(streamSeed(7n, "n"));
    expect(streamSeed(7n, "n")).not.toBe(streamSeed(7n, "target:critical"));
    const cand = STREAMS.candidate(7n, 3);
    expect(cand).toBe(streamSeed(7n, "cand:3"));
    expect(STREAMS.layout(cand, 2).next()).toBe(stream(cand, "start:2:layout").next());
    expect(STREAMS.ops(cand, 2).next()).toBe(stream(cand, "start:2:ops").next());
    expect(STREAMS.mech(cand, 2).next()).toBe(stream(cand, "start:2:mech").next());
    expect(STREAMS.layout(cand, 2, 1).next()).toBe(stream(cand, "start:2:layout#1").next());
    expect(STREAMS.n(7n).next()).toBe(stream(7n, "n").next());
    expect(STREAMS.target(7n, "critical").next()).toBe(stream(7n, "target:critical").next());
    expect(() => streamSeed(-1n, "n")).toThrow(RangeError);
  });
});

describe("loss", () => {
  const spec = resolveSpec(DOCK4, "s24x28");
  const targets = { dock_pressure: 4, safe_share: 0.5, critical: 5 };

  test("d = max(0, |v − t| − τ) / s, L = Σ w·d, with directions; hit only when every reading is known and L = 0", () => {
    const easy = lossOf({ dock_pressure: 2, safe_share: 0.9, critical: 1 }, targets, spec, "quick", 30);
    expect(easy.terms).toEqual([
      { metric: "dock_pressure", value: 2, target: 4, distance: 2, direction: "easy" },
      { metric: "safe_share", value: 0.9, target: 0.5, distance: 3.5, direction: "easy" },
      { metric: "critical", value: 1, target: 5, distance: 2, direction: "easy" },
    ]);
    expect(easy.loss).toBe(2 * 2 + 3.5 + 2);
    const hard = lossOf({ dock_pressure: 5, safe_share: 0.3, critical: 9 }, targets, spec, "quick", 30);
    expect(hard.terms.map((t) => t.direction)).toEqual(["hard", "hard", "hard"]);
    const within = lossOf({ dock_pressure: 4, safe_share: 0.54, critical: 5 }, targets, spec, "precise", 30);
    expect(within).toMatchObject({ loss: 0, hit: true });
    expect(within.terms.map((t) => t.direction)).toEqual(["on", "on", "on"]);
  });

  test("unknown readings: quick has no loss (the step is retracted), precise ranks them below every known value", () => {
    const quick = lossOf({ dock_pressure: null, safe_share: 0.5, critical: 5 }, targets, spec, "quick", 30);
    expect(quick).toMatchObject({ loss: null, hit: false });
    const precise = lossOf({ dock_pressure: 4, safe_share: 0.5, critical: null }, targets, spec, "precise", 30);
    // critical's largest deviation from 5 within 0..30 is 25 → (25 − 0) / 2 + 1.
    expect(precise).toMatchObject({ loss: 13.5, hit: false });
    expect(precise.terms[2]).toMatchObject({ direction: "unknown", value: null });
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
