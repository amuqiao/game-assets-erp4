// 出关组件的合格测试（conformance，B2-0014 §1.1、B2-0010 §3）：对登记表里的每一个实现循环执行，新实现登记后自动被测，
// 全部通过才能合入。四类组件各一组：难度模型、排布、加难选择、不可达策略；另有横跨的登记表测试。
import { describe, expect, test } from "vitest";
import { MakeConfigParams, UNREACHABLE_POLICIES } from "../../src/server/index.ts";
import {
  Board,
  beadCounts,
  blindAlong,
  type CarSpec,
  coreFor,
  DIFFICULTY_MODELS,
  deriveFleet,
  gameSeeds,
  LAYOUTS,
  OP_MIX,
  type OperationKey,
  Player,
  type PlayerPolicy,
  registry,
  replay,
  type ScoredOperation,
  SEARCH_STRATEGIES,
  SIZE_KEYS,
  SplitMix64,
  STREAMS,
  sizePreset,
  TIER_IDS,
  TrueLookahead,
} from "../../src/shared/index.ts";
import { layout, randomLevel, type TestLevel } from "./support/levels.ts";
import { artworkInput, childPlayer, runMake } from "./support/make.ts";
import { PRESET_SIZES, presetGrid } from "./support/presets.ts";

const boardOf = (lv: TestLevel): Board => Board.of(layout(lv));
const medium = (seed: number): TestLevel =>
  randomLevel(seed, { w: [3, 6], h: [4, 8], colors: [3, 5], columns: [2, 4], maxSeats: 4, maxCars: 24 });
const meanSeats = (board: Board) => board.geometry.beads / board.cars;
const playWith = (policy: PlayerPolicy, board: Board, seeds: Uint32Array) =>
  new Player(coreFor(board), policy).play(seeds, 0, seeds.length);
const cents = (v: number) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-9;

describe.each(DIFFICULTY_MODELS.entries)("DifficultyModel $key", (model) => {
  test("same seed, same result: two plays on the same level and streams agree game by game", () => {
    for (let seed = 1; seed <= 5; seed++) {
      const board = boardOf(medium(seed));
      const seeds = gameSeeds(BigInt(seed), "play", 48);
      expect(playWith(model.createPolicy(meanSeats(board)), board, seeds)).toEqual(
        playWith(model.createPolicy(meanSeats(board)), board, seeds),
      );
      expect(playWith(model.createSibling(meanSeats(board)), board, seeds)).toEqual(
        playWith(model.createSibling(meanSeats(board)), board, seeds),
      );
    }
  });

  test("only visible information: changing cars at position ≥ 2 leaves the opening choice unchanged", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const lv = medium(seed);
      const swapped = lv.columns.map((column) => [...column]);
      // Reverse the hidden tail (positions ≥ 2) of every column: the visible two rows stay the same.
      for (const column of swapped) column.splice(2, column.length - 2, ...column.slice(2).reverse());
      const a = boardOf(lv);
      const b = Board.of({ ...layout(lv), columns: swapped as CarSpec[][] });
      const [coreA, coreB] = [coreFor(a), coreFor(b)];
      if (coreA.waitingCount(coreA.initial(), 0) >= coreA.docks) continue;
      for (const create of [model.createPolicy, model.createSibling]) {
        const [pa, pb] = [create(meanSeats(a)), create(meanSeats(b))];
        for (const u of [0.01, 0.3, 0.6, 0.99])
          expect(pb.select(coreB, new TrueLookahead(coreB), coreB.initial(), 0, u)).toBe(
            pa.select(coreA, new TrueLookahead(coreA), coreA.initial(), 0, u),
          );
      }
    }
  });

  test("compass and referee are the same player: the policy taken twice by name plays the same games", () => {
    const board = boardOf(medium(9));
    const candidate = STREAMS.candidate(9n, 0);
    for (const kind of ["play", "measure"] as const) {
      const seeds = gameSeeds(candidate, kind, 64);
      const build = DIFFICULTY_MODELS.get(model.key).createPolicy(meanSeats(board));
      const measure = DIFFICULTY_MODELS.get(model.key).createPolicy(meanSeats(board));
      expect(playWith(measure, board, seeds)).toEqual(playWith(build, board, seeds));
    }
  });

  test("createPolicy and createSibling make a new instance each call; shared and fresh caches agree", () => {
    const board = boardOf(medium(3));
    const seeds = gameSeeds(3n, "play", 32);
    expect(model.createPolicy(1)).not.toBe(model.createPolicy(1));
    expect(model.createSibling(1)).not.toBe(model.createSibling(1));
    const shared = model.createPolicy(meanSeats(board));
    const first = playWith(shared, board, seeds);
    expect(playWith(shared, board, seeds)).toEqual(first);
    expect(playWith(model.createPolicy(meanSeats(board)), board, seeds)).toEqual(first);
  });

  test("tier intervals: two decimals, 0 ≤ lo ≤ hi ≤ 1, width ≥ 2ε or lo = hi; names apart from product tiers", () => {
    expect(Object.keys(model.tiers).length).toBeGreaterThan(0);
    for (const [name, [lo, hi]] of Object.entries(model.tiers)) {
      expect([cents(lo), cents(hi)], name).toEqual([true, true]);
      expect(0 <= lo && lo <= hi && hi <= 1, name).toBe(true);
      expect(lo === hi || hi - lo >= 2 * model.tolerance - 1e-9, name).toBe(true);
      expect((TIER_IDS as readonly string[]).includes(name), name).toBe(false);
    }
  });

  test("the precise game count resolves the tolerance: 2 SE at p = 0.5 is at most ε", () => {
    expect(2 * Math.sqrt(0.25 / model.games.precise)).toBeLessThanOrEqual(model.tolerance);
  });

  test("quickPlan has a plan for every preset size", () => {
    for (const size of SIZE_KEYS) {
      const plan = model.quickPlan(size);
      for (const n of [plan.quick, plan.extra, plan.evaluations]) expect(Number.isSafeInteger(n) && n > 0).toBe(true);
      expect(typeof plan.sequential).toBe("boolean");
    }
  });
});

describe.each(LAYOUTS.entries)("LayoutStrategy $key", (strategy) => {
  test.each(PRESET_SIZES)(
    "%s: a non-empty, winning, blind-free base with the same fleet; same seed same base",
    (size) => {
      const grid = presetGrid(size);
      const preset = sizePreset(size);
      const fleet = deriveFleet(beadCounts(grid.rows), preset.seatCap);
      const input = (seed: bigint) => ({
        grid,
        fleet,
        columns: preset.columns,
        docks: 5 as const,
        rng: STREAMS.layout(seed, 0),
        perturb: false,
      });
      const built = strategy.build(input(5n));
      if ("fail" in built) throw new Error(built.fail);
      expect(built.columns).toHaveLength(preset.columns);
      for (const column of built.columns) expect(column.length).toBeGreaterThan(0);
      const core = coreFor(
        Board.of({ width: grid.width, height: grid.height, rows: grid.rows, columns: built.columns }),
      );
      // Replay with 5 docks wins, so at most 5 cars ever wait.
      expect(replay(core, built.witness).won).toBe(true);
      expect(blindAlong(core, built.witness)).toBe(0);
      const key = (c: CarSpec) => `${c.color}${c.seats}`;
      expect(built.columns.flat().map(key).sort()).toEqual(fleet.map(key).sort());
      expect(strategy.build(input(5n))).toEqual(built);
    },
  );
});

describe.each(SEARCH_STRATEGIES.entries)("SearchStrategy $key", (strategy) => {
  const option = (op: OperationKey, score: number): ScoredOperation => ({
    op,
    score,
    k: 1,
    moves: [{ op, key: op, target: op, apply: (arr) => arr }],
  });
  const inputs: readonly (readonly ScoredOperation[])[] = [
    [option("O1", 3), option("O2", 2), option("O3", 2), option("O4", 0)],
    [option("O2", 2), option("O3", 2)],
    [option("O1", -1), option("O4", 0)],
    [option("O4", 0)],
  ];

  test("picks only from its input; an empty input gives null", () => {
    for (const scored of inputs)
      for (let seed = 0n; seed < 16n; seed++)
        expect(scored).toContain(strategy.select(scored, OP_MIX, new SplitMix64(seed)));
    expect(strategy.select([], OP_MIX, new SplitMix64(1n))).toBeNull();
  });

  test("same input, same seed, same choice", () => {
    for (const scored of inputs)
      for (let seed = 0n; seed < 16n; seed++)
        expect(strategy.select(scored, OP_MIX, new SplitMix64(seed))).toBe(
          strategy.select(scored, OP_MIX, new SplitMix64(seed)),
        );
  });
});

describe.each(UNREACHABLE_POLICIES.entries)("UnreachablePolicy $key", (policy) => {
  const model = DIFFICULTY_MODELS.get("l2");
  const input = (nearest: number | null) => ({
    model: { name: model.key, title: model.title },
    target: 0.6,
    tolerance: model.tolerance,
    interval: [0.5, 0.75] as const,
    nearest,
  });

  test("same input, same decision; an emit note names the model and says which way or that the reading is missing", () => {
    for (const nearest of [0.9, 0.2, null]) {
      const decision = policy.decide(input(nearest));
      expect(policy.decide(input(nearest))).toEqual(decision);
      if (decision.action !== "emit") continue;
      expect(decision.note).toContain(model.title);
      expect(decision.note).toMatch(nearest === null ? /没有精测读数/ : nearest > 0.6 ? /偏易/ : /偏难/);
    }
  });

  test("it is called only when every candidate misses: a run with a hit has no fallback step", async () => {
    const cat = artworkInput("s17x18", "猫");
    const config = { unreachable: { name: policy.key } };
    const hit = await runMake({ spec: "easy", seed: 7, candidates: 1, config }, cat);
    expect(hit.output.items[0]?.attributes.spec_hit).toBe(true);
    expect(hit.steps).not.toContain("fallback");
    const miss = await runMake(
      // The cat's base wins every game, above the easy tier's top: with one evaluation it can only miss.
      {
        spec: { key: "never", title: "不可能", difficulty: { model: "l2", tier: "easy" } },
        seed: 7,
        candidates: 1,
        config: { ...config, stop: { evaluations: 1 } },
      },
      cat,
      { children: childPlayer({}) },
    );
    expect(miss.steps).toContain("fallback");
  });
});

describe("registries (across all components)", () => {
  test("names are unique, versions positive integers, an unregistered name fails loudly", () => {
    for (const r of [DIFFICULTY_MODELS, LAYOUTS, SEARCH_STRATEGIES, UNREACHABLE_POLICIES]) {
      expect(new Set(r.keys).size).toBe(r.keys.length);
      for (const entry of r.entries) {
        expect(Number.isSafeInteger(entry.version) && entry.version >= 1, entry.key).toBe(true);
        expect(entry.title.length, entry.key).toBeGreaterThan(0);
      }
      expect(() => r.get("no_such_component")).toThrow(RangeError);
    }
    const one = { key: "a", version: 1, title: "甲" };
    expect(() => registry("thing", [one, one])).toThrow(/registered twice/);
    expect(() => registry("thing", [{ ...one, version: 0 }])).toThrow(/positive integers/);
  });

  test("the Job contract offers exactly the registered names; a written slot needs its name", () => {
    const shape = MakeConfigParams.shape;
    const names = (slot: "layout" | "search" | "unreachable") =>
      shape[slot].unwrap().shape.name.options.map((o) => o.value);
    expect(names("layout")).toEqual([...LAYOUTS.keys]);
    expect(names("search")).toEqual([...SEARCH_STRATEGIES.keys]);
    expect(names("unreachable")).toEqual([...UNREACHABLE_POLICIES.keys]);
    for (const slot of ["layout", "search", "unreachable"] as const)
      expect(MakeConfigParams.safeParse({ [slot]: {} }).success, slot).toBe(false);
  });
});
