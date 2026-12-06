// 出关的合格测试（conformance，B2-0014 §1.1、B2-0010 §3）：对难度尺子表里的每一项循环执行（玩家由项的 meta 造），新尺子登记后自动被测；
// 不可达时的处理（骨架代码）另有一组。登记表本身的检查在 SDK 的合同测试里。
import { describe, expect, test } from "vitest";
import { unreachableNote } from "../../src/server/index.ts";
import { DIFFICULTY_RULERS } from "../../src/server/registries.ts";
import {
  Board,
  type CarSpec,
  coreFor,
  gameSeeds,
  Player,
  type PlayerPolicy,
  policyFor,
  quickPlan,
  SIZE_KEYS,
  STREAMS,
  siblingFor,
  TIER_IDS,
  VisibleLookahead,
} from "../../src/shared/index.ts";
import { layout, randomLevel, type TestLevel } from "./support/levels.ts";
import { artworkInput, reportOf, runMake } from "./support/make.ts";

const boardOf = (lv: TestLevel): Board => Board.of(layout(lv));
const medium = (seed: number): TestLevel =>
  randomLevel(seed, { w: [3, 6], h: [4, 8], colors: [3, 5], columns: [2, 4], maxSeats: 4, maxCars: 24 });
const meanSeats = (board: Board) => board.geometry.beads / board.cars;
const playWith = (policy: PlayerPolicy, board: Board, seeds: Uint32Array) =>
  new Player(coreFor(board), policy).play(seeds, 0, seeds.length);
const cents = (v: number) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-9;

describe.each(DIFFICULTY_RULERS.entries)("difficulty ruler $key", (model) => {
  test("same seed, same result: two plays on the same level and streams agree game by game", () => {
    for (let seed = 1; seed <= 5; seed++) {
      const board = boardOf(medium(seed));
      const seeds = gameSeeds(BigInt(seed), "play", 48);
      expect(playWith(policyFor(model.meta.player, meanSeats(board)), board, seeds)).toEqual(
        playWith(policyFor(model.meta.player, meanSeats(board)), board, seeds),
      );
      expect(playWith(siblingFor(model.meta.player, meanSeats(board)), board, seeds)).toEqual(
        playWith(siblingFor(model.meta.player, meanSeats(board)), board, seeds),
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
      for (const create of [policyFor, siblingFor]) {
        const [pa, pb] = [create(model.meta.player, meanSeats(a)), create(model.meta.player, meanSeats(b))];
        for (const u of [0.01, 0.3, 0.6, 0.99])
          expect(pb.select(coreB, new VisibleLookahead(coreB), coreB.initial(), 0, u)).toBe(
            pa.select(coreA, new VisibleLookahead(coreA), coreA.initial(), 0, u),
          );
      }
    }
  });

  test("compass and referee are the same player: the policy taken twice by name plays the same games", () => {
    const board = boardOf(medium(9));
    const candidate = STREAMS.candidate(9n, 0);
    for (const kind of ["play", "measure"] as const) {
      const seeds = gameSeeds(candidate, kind, 64);
      const build = policyFor(DIFFICULTY_RULERS.get(model.key).meta.player, meanSeats(board));
      const measure = policyFor(DIFFICULTY_RULERS.get(model.key).meta.player, meanSeats(board));
      expect(playWith(measure, board, seeds)).toEqual(playWith(build, board, seeds));
    }
  });

  test("policyFor and siblingFor make a new instance each call; shared and fresh caches agree", () => {
    const board = boardOf(medium(3));
    const seeds = gameSeeds(3n, "play", 32);
    expect(policyFor(model.meta.player, 1)).not.toBe(policyFor(model.meta.player, 1));
    expect(siblingFor(model.meta.player, 1)).not.toBe(siblingFor(model.meta.player, 1));
    const shared = policyFor(model.meta.player, meanSeats(board));
    const first = playWith(shared, board, seeds);
    expect(playWith(shared, board, seeds)).toEqual(first);
    expect(playWith(policyFor(model.meta.player, meanSeats(board)), board, seeds)).toEqual(first);
  });

  test("tier intervals: two decimals, 0 ≤ lo ≤ hi ≤ 1, width ≥ 2ε or lo = hi; names apart from product tiers", () => {
    expect(Object.keys(model.meta.tiers).length).toBeGreaterThan(0);
    for (const [name, [lo, hi]] of Object.entries(model.meta.tiers)) {
      expect([cents(lo), cents(hi)], name).toEqual([true, true]);
      expect(0 <= lo && lo <= hi && hi <= 1, name).toBe(true);
      expect(lo === hi || hi - lo >= 2 * model.meta.tolerance - 1e-9, name).toBe(true);
      expect((TIER_IDS as readonly string[]).includes(name), name).toBe(false);
    }
  });

  test("the precise game count resolves the tolerance: 2 SE at p = 0.5 is at most ε", () => {
    expect(2 * Math.sqrt(0.25 / model.meta.games.precise)).toBeLessThanOrEqual(model.meta.tolerance);
  });

  test("quickPlan has a plan for every preset size", () => {
    for (const size of SIZE_KEYS) {
      const plan = quickPlan(model.meta, size);
      for (const n of [plan.quick, plan.extra, plan.evaluations]) expect(Number.isSafeInteger(n) && n > 0).toBe(true);
      expect(typeof plan.sequential).toBe("boolean");
    }
  });
});

describe("unreachable: the nearest candidate is emitted with a note", () => {
  const model = DIFFICULTY_RULERS.get("l2");
  const input = (nearest: number) => ({
    modelTitle: model.title,
    target: 0.6,
    tolerance: model.meta.tolerance,
    interval: [0.5, 0.75] as const,
    nearest,
  });

  test("the note names the model and says which way", () => {
    for (const nearest of [0.9, 0.2]) {
      const note = unreachableNote(input(nearest));
      expect(note).toContain(model.title);
      expect(note).toMatch(nearest > 0.6 ? /偏易/ : /偏难/);
    }
  });

  test("only a run where every candidate misses carries the note", async () => {
    const cat = artworkInput("s17x18", "猫");
    const hit = await runMake({ spec: "easy", seed: 7, candidates: 1 }, cat);
    expect(hit.output.items[0]?.attributes.spec_hit).toBe(true);
    expect(JSON.stringify(reportOf(hit.output))).not.toContain("全部候选都没命中");
    const miss = await runMake(
      // The cat's base wins every game, above the easy tier's top: with one evaluation it can only miss.
      {
        spec: { key: "never", title: "不可能", difficulty: { model: "l2", tier: "easy" } },
        seed: 7,
        candidates: 1,
        config: { stop: { evaluations: 1 } },
      },
      cat,
      { smallStop: false },
    );
    expect(miss.output.items[0]?.attributes.spec_hit).toBe(false);
    expect(JSON.stringify(reportOf(miss.output))).toContain("全部候选都没命中");
  });
});
