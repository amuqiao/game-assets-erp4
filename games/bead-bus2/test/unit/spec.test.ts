// 规格（B2-0008 §3、§5，R19、R30、R32、R41、R47）：规格 = 难度模型 + 档位 + 结构约束；形状 + 语义一次报全（模型已
// 登记、档位在模型里，含 by_size）；机制要求三选一（无 / 密度加权重 / 教学，R51）；预设对 17×18 统一入门覆盖（R39，starter 档）；by_size 按
// 叶子键整体替换、只能换档位；区间、ε、s 取自难度模型；N 在「规格区间 ∩ [尺寸下限, 画作颜色数]」内由种子取，交集为空
// 不可准入；目标点从 [lo + ε, hi − ε] 抽 0.01 的整数倍；损失带容差、尺度与方向；缺口与步长；子流按名字确定派生。
import { describe, expect, test } from "vitest";
import { artSizeByKey } from "../../src/server/art/sizes.ts";
import { DIFFICULTY_MODELS } from "../../src/server/registries.ts";
import { parseSpec } from "../../src/server/spec.ts";
import {
  BLIND_MAX_DEFAULT,
  checkSpec,
  drawN,
  drawTarget,
  gameSeeds,
  gapOf,
  INTRO_17X18,
  l2,
  lossOf,
  MECHANISM_DENSITY,
  mechLevelOf,
  overlaySpec,
  resolveMechanisms,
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
const codes = (spec: SpecInput) => checkSpec(spec, DIFFICULTY_MODELS).map((p) => [p.path, p.code]);

describe("spec validation", () => {
  test("every preset is valid, the mechanism presets included (P2-14)", () => {
    for (const spec of SPEC_PRESETS) expect(checkSpec(spec, DIFFICULTY_MODELS), spec.key).toEqual([]);
    expect(SPEC_PRESETS.map((s) => s.key)).toEqual([
      "easy",
      "regular",
      "hard",
      "teach-freeze",
      "teach-mystery",
      "teach-tunnel",
      "teach-pair",
    ]);
    // Difficulty presets carry no mechanisms and clear them at 17×18; teach presets keep theirs at every size.
    for (const key of ["easy", "regular", "hard"]) {
      expect(specPreset(key).structure.mechanisms, key).toBeNull();
      expect(specPreset(key).by_size?.s17x18?.structure?.mechanisms, key).toBeNull();
    }
    for (const kind of ["freeze", "mystery", "tunnel", "pair"]) {
      const teach = specPreset(`teach-${kind}`);
      expect(teach.structure.mechanisms).toEqual({ teach: kind });
      expect(teach.by_size?.s17x18?.structure?.mechanisms).toBeUndefined();
      expect(resolveSpec(teach, "s17x18", DIFFICULTY_MODELS).mechanisms).toEqual({ teach: kind });
    }
    expect(parseSpec(REGULAR)).toEqual({ ok: true, spec: REGULAR });
  });

  test("semantic problems are all listed at once", () => {
    const bad: SpecInput = {
      ...REGULAR,
      structure: {
        ...REGULAR.structure,
        seat_cap: 65,
        colors: [5, 3],
        blind_max: -1,
        dock_slack_min: 5,
        mechanisms: { density: [0.3, 0.6], weights: { freeze: 0, pair: 0, mystery: 0, tunnel: 0 } },
        tunnel_length: [0, 4],
      },
      difficulty: { model: "l2", tier: "intro" },
      by_size: {
        s38x52: { structure: { seat_cap: 0, dock_slack_min: -1 }, difficulty: { tier: "casual" } },
      },
    };
    expect(codes(bad)).toEqual([
      ["difficulty.tier", "SPEC_TIER_UNKNOWN"],
      ["structure.seat_cap", "SPEC_OUT_OF_RANGE"],
      ["structure.colors", "SPEC_INTERVAL_ORDER"],
      ["structure.blind_max", "SPEC_OUT_OF_RANGE"],
      ["structure.dock_slack_min", "SPEC_OUT_OF_RANGE"],
      ["structure.mechanisms.density", "SPEC_MECHANISMS"],
      ["structure.mechanisms.weights", "SPEC_MECHANISMS"],
      ["structure.tunnel_length[0]", "SPEC_OUT_OF_RANGE"],
      ["by_size.s38x52.structure.seat_cap", "SPEC_OUT_OF_RANGE"],
      ["by_size.s38x52.structure.dock_slack_min", "SPEC_OUT_OF_RANGE"],
      ["by_size.s38x52.difficulty.tier", "SPEC_TIER_UNKNOWN"],
    ]);
    // An unregistered model: its tiers cannot be checked.
    expect(codes({ ...REGULAR, difficulty: { model: "l9", tier: "regular" } })).toEqual([
      ["difficulty.model", "SPEC_MODEL_UNKNOWN"],
    ]);
  });

  test("mechanism requests: density bounds, weights and the teach name are checked (SPEC_MECHANISMS), by_size included", () => {
    const withMech = (mechanisms: SpecInput["structure"]["mechanisms"]): SpecInput => ({
      ...REGULAR,
      structure: { ...REGULAR.structure, mechanisms },
    });
    const ok = [
      null,
      { density: [0, 0] },
      { density: [0, 0.5] },
      { density: [0.1, 0.1], weights: { pair: 3 } },
      { density: [0.1, 0.2], weights: { freeze: 0, pair: 0, mystery: 2, tunnel: 0 } },
      { teach: "tunnel" },
    ] as const;
    for (const m of ok) expect(codes(withMech(m)), JSON.stringify(m)).toEqual([]);
    const bad = [
      { density: [-0.01, 0.1] },
      { density: [0.2, 0.1] },
      { density: [0.1, 0.51] },
      { density: [0.1, 0.2], weights: { freeze: -1 } },
      { density: [0.1, 0.2], weights: { freeze: 1.5 } },
      { density: [0.1, 0.2], weights: { freeze: 0, pair: 0, mystery: 0, tunnel: 0 } },
      { teach: "ice" },
    ] as unknown as SpecInput["structure"]["mechanisms"][];
    for (const m of bad)
      expect(
        codes(withMech(m)).map((c) => c[1]),
        JSON.stringify(m),
      ).toEqual(["SPEC_MECHANISMS"]);
    const sized: SpecInput = {
      ...REGULAR,
      by_size: { s30x32: { structure: { mechanisms: { density: [0.4, 0.9] } } } },
    };
    expect(codes(sized)).toEqual([["by_size.s30x32.structure.mechanisms.density", "SPEC_MECHANISMS"]]);
  });

  test("the zod shape takes the three mechanism forms and rejects the old per-kind intervals and use", () => {
    for (const mechanisms of [
      null,
      { density: [0.05, 0.1] },
      { density: [0.1, 0.2], weights: { tunnel: 0 } },
      { teach: "pair" },
    ])
      expect(
        parseSpec({ ...REGULAR, structure: { ...REGULAR.structure, mechanisms } }).ok,
        JSON.stringify(mechanisms),
      ).toBe(true);
    for (const extra of [
      { mechanisms: { freeze: [0, 1], pair: [0, 0], mystery: [0, 0], tunnel: [0, 0] } },
      { mechanisms: { density: [0.1, 0.2], teach: "pair" } },
      { mechanisms: { teach: "ice" } },
      { mechanism_use: "teach" },
      { mechanism_max: 3 },
    ])
      expect(
        parseSpec({ ...REGULAR, structure: { ...REGULAR.structure, ...extra } }),
        JSON.stringify(extra),
      ).toMatchObject({
        ok: false,
        problems: [{ code: "SPEC_SHAPE" }],
      });
  });

  test("overlay writes the density tier into the top level; by_size then replaces it as a whole (R51)", () => {
    expect(overlaySpec(REGULAR, "none")).toEqual({ ok: true, spec: REGULAR });
    for (const level of ["light", "medium", "heavy"] as const) {
      const r = overlaySpec(REGULAR, level);
      if (!r.ok) throw new Error("overlay refused");
      // Key and title stay; only the top-level mechanisms change; weights are left to the default.
      expect(r.spec).toEqual({
        ...REGULAR,
        structure: { ...REGULAR.structure, mechanisms: { density: MECHANISM_DENSITY[level] } },
      });
      expect(checkSpec(r.spec, DIFFICULTY_MODELS)).toEqual([]);
      expect(resolveSpec(r.spec, "s30x32", DIFFICULTY_MODELS).mechanisms).toEqual({
        density: MECHANISM_DENSITY[level],
        weights: { freeze: 1, pair: 1, mystery: 1, tunnel: 1 },
      });
      // 17×18 clears it through by_size.
      expect(resolveSpec(r.spec, "s17x18", DIFFICULTY_MODELS).mechanisms).toBeNull();
      expect(mechLevelOf(resolveSpec(r.spec, "s30x32", DIFFICULTY_MODELS), level)).toBe(level);
      expect(mechLevelOf(resolveSpec(r.spec, "s17x18", DIFFICULTY_MODELS), level)).toBe("none");
    }
    expect(MECHANISM_DENSITY.light[1]).toBeLessThanOrEqual(MECHANISM_DENSITY.medium[1]);
    expect(MECHANISM_DENSITY.medium[1]).toBeLessThanOrEqual(MECHANISM_DENSITY.heavy[1]);
  });

  test("overlay on a spec that already asks for mechanisms is SPEC_MECHANISMS_TWICE (top level, teach, by_size)", () => {
    const refuse = (spec: SpecInput) => {
      const r = overlaySpec(spec, "heavy");
      if (r.ok) throw new Error("overlay accepted");
      return r.problems.map((p) => [p.path, p.code]);
    };
    expect(refuse(specPreset("teach-pair"))).toEqual([["structure.mechanisms", "SPEC_MECHANISMS_TWICE"]]);
    expect(refuse({ ...REGULAR, structure: { ...REGULAR.structure, mechanisms: { density: [0.1, 0.2] } } })).toEqual([
      ["structure.mechanisms", "SPEC_MECHANISMS_TWICE"],
    ]);
    expect(refuse({ ...REGULAR, by_size: { s30x32: { structure: { mechanisms: { teach: "freeze" } } } } })).toEqual([
      ["by_size.s30x32.structure.mechanisms", "SPEC_MECHANISMS_TWICE"],
    ]);
    // A by_size null is not "asking for mechanisms".
    expect(overlaySpec(REGULAR, "light").ok).toBe(true);
  });

  test("mech_level: none / light / medium / heavy / custom / teach", () => {
    const at = (spec: SpecInput, size: "s30x32" | "s17x18" = "s30x32") => resolveSpec(spec, size, DIFFICULTY_MODELS);
    expect(mechLevelOf(at(REGULAR), "none")).toBe("none");
    expect(mechLevelOf(at(specPreset("teach-freeze")), "none")).toBe("teach");
    expect(mechLevelOf(at(specPreset("teach-freeze"), "s17x18"), "none")).toBe("teach");
    const inline: SpecInput = { ...REGULAR, structure: { ...REGULAR.structure, mechanisms: { density: [0.1, 0.2] } } };
    expect(mechLevelOf(at(inline), "none")).toBe("custom");
  });

  test("weights default to 1 each, so omitting and spelling the default resolve identically", () => {
    expect(resolveMechanisms({ density: [0.1, 0.2] })).toEqual(
      resolveMechanisms({ density: [0.1, 0.2], weights: { freeze: 1, pair: 1, mystery: 1, tunnel: 1 } }),
    );
    expect(resolveMechanisms({ density: [0.1, 0.2], weights: { tunnel: 0 } })).toEqual({
      density: [0.1, 0.2],
      weights: { freeze: 1, pair: 1, mystery: 1, tunnel: 0 },
    });
    expect(resolveMechanisms(null)).toBeNull();
    expect(resolveMechanisms({ teach: "pair" })).toEqual({ teach: "pair" });
  });

  test("the old target, tolerance, layout and policy fields are unknown keys now (R47)", () => {
    for (const extra of [
      { targets: { l2_win_rate: [0.5, 0.75] } },
      { tolerance: { l2_win_rate: 0.05 } },
      { on_unreachable: "nearest" },
      { structure: { ...REGULAR.structure, layout: "peel_cluster" } },
      { structure: { ...REGULAR.structure, p_greedy_min: 0.1 } },
      { by_size: { s30x32: { targets: { l2_win_rate: [0.5, 0.6] } } } },
      { difficulty: { model: "l2", tier: "regular", interval: [0.5, 0.75] } },
    ])
      expect(parseSpec({ ...REGULAR, ...extra }), JSON.stringify(extra)).toMatchObject({
        ok: false,
        problems: [{ code: "SPEC_SHAPE" }],
      });
  });

  test("every preset uses the l2 model and treats 17×18 as the intro level (R39, R42)", () => {
    for (const spec of SPEC_PRESETS) {
      expect(spec.difficulty.model, spec.key).toBe(l2.key);
      expect(Object.hasOwn(l2.tiers, spec.difficulty.tier), spec.key).toBe(true);
      expect(spec.structure.blind_max, spec.key).toBe(BLIND_MAX_DEFAULT);
      expect(spec.structure.colors, spec.key).toBeNull();
      expect(resolveSpec(spec, "s17x18", DIFFICULTY_MODELS), spec.key).toMatchObject({
        difficulty: { tier: INTRO_17X18.difficulty?.tier, interval: l2.tiers[INTRO_17X18.difficulty?.tier ?? ""] },
        dockSlackMin: INTRO_17X18.structure?.dock_slack_min,
      });
    }
    // All other sizes share one tier per spec (no per-size tiers).
    for (const size of ["s24x28", "s30x32", "s38x42", "s38x52"] as const)
      expect(resolveSpec(REGULAR, size, DIFFICULTY_MODELS).difficulty.interval).toEqual(
        l2.tiers[REGULAR.difficulty.tier],
      );
  });

  test("the zod shape rejects unknown fields, wrong types and unknown sizes before the semantic check", () => {
    const r = parseSpec({ ...REGULAR, extra: 1, difficulty: { model: "l2" }, by_size: { s99x99: {} } });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.problems.every((p) => p.code === "SPEC_SHAPE")).toBe(true);
    expect(r.problems.map((p) => p.path)).toEqual(expect.arrayContaining(["difficulty.tier", "by_size", ""]));
  });
});

describe("spec resolution", () => {
  test("defaults fill in: Smax and columns from the size; interval, tolerance and scale from the model", () => {
    expect(resolveSpec(REGULAR, "s30x32", DIFFICULTY_MODELS)).toEqual({
      key: "regular",
      title: REGULAR.title,
      size: "s30x32",
      difficulty: {
        model: l2.key,
        version: l2.version,
        title: l2.title,
        tier: REGULAR.difficulty.tier,
        interval: l2.tiers[REGULAR.difficulty.tier],
        tolerance: l2.tolerance,
        scale: l2.scale,
      },
      seatCap: sizePreset("s30x32").seatCap,
      columns: sizePreset("s30x32").columns,
      colors: null,
      blindMax: REGULAR.structure.blind_max,
      dockSlackMin: REGULAR.structure.dock_slack_min,
      mechanisms: null,
      tunnelLength: null,
    });
  });

  test("by_size replaces whole leaf keys of that size only", () => {
    const spec: SpecInput = {
      ...REGULAR,
      structure: { ...REGULAR.structure, colors: [8, 12], dock_slack_min: 1 },
      by_size: {
        s38x52: { structure: { seat_cap: 40, colors: [14, 16], dock_slack_min: 0 }, difficulty: { tier: "hard" } },
      },
    };
    expect(resolveSpec(spec, "s38x52", DIFFICULTY_MODELS)).toMatchObject({
      seatCap: 40,
      columns: 5,
      colors: [14, 16],
      dockSlackMin: 0,
      difficulty: { model: "l2", tier: "hard", interval: l2.tiers.hard },
    });
    expect(resolveSpec(spec, "s38x42", DIFFICULTY_MODELS)).toMatchObject({
      seatCap: sizePreset("s38x42").seatCap,
      colors: [8, 12],
      dockSlackMin: 1,
      difficulty: { tier: "regular", interval: l2.tiers.regular },
    });
  });
});

describe("draws", () => {
  test("N: no merge by default (R44); a spec color range draws N once in spec ∩ [size floor, artwork colours]", () => {
    const spec = resolveSpec(
      { ...REGULAR, structure: { ...REGULAR.structure, colors: [7, 9] } },
      "s30x32",
      DIFFICULTY_MODELS,
    );
    const seen = new Set<number>();
    for (let seed = 0n; seed < 64n; seed++) {
      const r = drawN(spec, 10, seed);
      if (!r.ok) throw new Error(r.detail);
      expect(r.range).toEqual([7, 9]);
      seen.add(r.n);
    }
    expect([...seen].sort()).toEqual([7, 8, 9]);
    expect(drawN(spec, 6, 1n)).toEqual({
      ok: false,
      range: [7, 6],
      detail: "画作 6 色，规格要求至少 7 色（只能往下合并、不能补色）",
    });
    // No spec interval: N is the artwork's own count, whatever the seed (R44).
    const open = resolveSpec(REGULAR, "s30x32", DIFFICULTY_MODELS);
    for (const seed of [1n, 9n, 77n]) expect(drawN(open, 9, seed)).toEqual({ ok: true, n: 9, range: [9, 9] });
    expect(drawN(resolveSpec(REGULAR, "s17x18", DIFFICULTY_MODELS), 3, 9n)).toEqual({ ok: true, n: 3, range: [3, 3] });
    const floor = artSizeByKey("s30x32").colors.min;
    expect(drawN(open, floor - 1, 1n)).toEqual({
      ok: false,
      range: [floor, floor - 1],
      detail: `画作 ${floor - 1} 色，低于该尺寸的颜色下限 ${floor}（只能往下合并、不能补色）`,
    });
    // lo = hi pins N.
    const pinned = resolveSpec(
      { ...REGULAR, structure: { ...REGULAR.structure, colors: [8, 8] } },
      "s30x32",
      DIFFICULTY_MODELS,
    );
    expect(drawN(pinned, 10, 3n)).toMatchObject({ ok: true, n: 8 });
  });

  test("the target point is a multiple of 0.01 in [lo + ε, hi − ε]; lo = hi pins it", () => {
    const at = (interval: readonly [number, number], tolerance = 0.05) => ({ interval, tolerance });
    const spec = at([0.5, 0.75]);
    const seen = new Set<number>();
    for (let seed = 0n; seed < 300n; seed++) {
      const t = drawTarget(spec, seed);
      expect(Math.round(t * 100) / 100).toBe(t);
      expect(t).toBeGreaterThanOrEqual(0.55);
      expect(t).toBeLessThanOrEqual(0.7);
      seen.add(t);
    }
    expect(seen.size).toBe(16);
    expect(drawTarget(spec, 42n)).toBe(drawTarget(spec, 42n));
    expect(drawTarget(at([0.6, 0.6]), 1n)).toBe(0.6);
    // Exactly 2ε wide: the only point is the middle.
    expect(drawTarget(at([0.5, 0.6]), 5n)).toBe(0.55);
    expect(drawTarget(at([0.9, 1], 0.05), 3n)).toBe(0.95);
    // The stream name stays `target:l2_win_rate` whatever the model (B2-0008 §5).
    const t = drawTarget(spec, 9n);
    expect(t).toBe((55 + stream(9n, "target:l2_win_rate").below(16)) / 100);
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
    expect(STREAMS.target(7n).next()).toBe(stream(7n, "target:l2_win_rate").next());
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
