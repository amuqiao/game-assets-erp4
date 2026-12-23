// tick 循环与呈现时间线（B2-0009 §2、§3，B2-0011 §1「试玩器」）：同一被接受发车序列在会话、试玩器（任意帧长）与
// 求解器的推进里锁定与结局相同；车位停满时拒绝发车且局面不变；5 个开放车位；卡住即失败；收尾加速；
// 逐 tick 的五态守恒与画面可点（D2-80、D2-84、D2-85）。
import { describe, expect, test } from "vitest";
import { advance, newClock } from "../../../player/src/clock.ts";
import { WitnessDemo } from "../../../player/src/demo.ts";
import {
  Board,
  DEFAULT_PLAN,
  Game,
  type GameEvent,
  type Level,
  RuleCore,
  Session,
  SplitMix64,
} from "../../../src/shared/index.ts";
import { layout, level, locksOf, type TestLevel } from "../support/levels.ts";
import { solvableLevels } from "./support/levels.ts";

const asTest = (lv: Level): TestLevel => ({
  artwork: { width: lv.artwork.width, height: lv.artwork.height, rows: lv.artwork.rows },
  columns: lv.columns,
  levelSeed: lv.levelSeed,
});

/**
 * 按真实帧长驱动游戏：每帧先按策略决定要不要点（只看此刻能不能发），再让时钟跑出整数个 tick。返回事件与 tick 数。
 */
function playByFrames(
  game: Game,
  frameMs: number,
  choose: (game: Game) => string | null,
): { events: GameEvent[]; frames: number } {
  const clock = newClock();
  const events: GameEvent[] = [...game.drainEvents()];
  let frames = 0;
  while (game.state !== "won" && game.state !== "failed") {
    if (frames++ > 2_000_000) throw new Error("game did not end");
    if (game.pendingInputs === 0 && game.state === "playing") {
      const id = choose(game);
      if (id !== null) game.send({ k: "tapCar", id });
    }
    for (let n = advance(clock, frameMs); n > 0; n--) {
      game.step();
      events.push(...game.drainEvents());
    }
  }
  return { events, frames };
}

/** 沿列序列 `cols` 点：下一列此刻能发才点。 */
const following =
  (cols: readonly number[]) =>
  (game: Game): string | null => {
    const col = cols[game.session.dispatched];
    if (col === undefined) return null;
    const id = game.session.frontCar(col);
    return id !== null && game.tapRefusal(id) === null ? id : null;
  };

/** 随机合法策略：画面静止时在可发的列里随机挑一列（种子固定）。 */
const randomLegal = (seed: number) => {
  const rng = new SplitMix64(BigInt(seed));
  return (game: Game): string | null => {
    if (!game.presenter.playbackStopped()) return null;
    const cols = game.session.dispatchableColumns();
    if (cols.length === 0) return null;
    return game.session.frontCar(cols[rng.below(cols.length)] as number);
  };
};

describe("the same accepted dispatch order gives the same locks and outcome", () => {
  const levels = solvableLevels(12);

  test("following the witness at any frame length wins with the same locks as the session with instant returns", () => {
    for (const lv of levels) {
      const reference = new Session(asTest(lv));
      reference.settleAll();
      for (const col of lv.witness) {
        expect(reference.tapCar(reference.frontCar(col) as string)).toBe("dispatched");
        reference.settleAll();
      }
      expect(reference.isWin()).toBe(true);
      for (const frameMs of [1, 7, 16, 33, 100, 250]) {
        const game = new Game(asTest(lv));
        playByFrames(game, frameMs, following(lv.witness));
        expect(game.state).toBe("won");
        expect(locksOf(game.session)).toEqual(locksOf(reference));
      }
    }
  });

  test("random legal play: the session in the player matches the session and the solver's core step by step", () => {
    for (const [i, lv] of levels.entries()) {
      const game = new Game(asTest(lv));
      const core = new RuleCore(Board.of(layout(asTest(lv))), { docks: 5 });
      let state = core.initial();
      const clock = newClock();
      const choose = randomLegal(i + 1);
      const order: number[] = [];
      while (game.state === "playing") {
        if (game.presenter.playbackStopped() && game.pendingInputs === 0) {
          // 静止时，玩家能发的列 = 求解器在同一局面的合法动作（5 个车位）。
          const legal = Array.from({ length: lv.columns.length }, (_, c) => c).filter((c) =>
            core.canDispatch(state, 0, c),
          );
          expect(game.session.dispatchableColumns()).toEqual(legal);
          const id = choose(game);
          if (id !== null) {
            const col = game.session.car(id).col;
            game.send({ k: "tapCar", id });
            order.push(col);
            state = core.dispatch(state, col) as Uint8Array;
            expect(state).not.toBeNull();
          }
        }
        for (let n = advance(clock, 16); n > 0; n--) game.step();
      }
      expect(game.state === "won").toBe(core.isWin(state, 0));
      const replay = new Session(asTest(lv));
      replay.settleAll();
      for (const col of order) {
        expect(replay.tapCar(replay.frontCar(col) as string)).toBe("dispatched");
        replay.settleAll();
      }
      expect(locksOf(game.session)).toEqual(locksOf(replay));
      expect(game.session.dispatched).toBe(order.length);
    }
  });

  test("an input record replayed twice is identical tick by tick (D2-85)", () => {
    const lv = asTest(levels[0] as Level);
    const snapshot = (game: Game) =>
      JSON.stringify([
        game.tick,
        game.state,
        game.session.locks.length,
        [...game.presenter.boarded],
        game.session.docks,
      ]);
    const run = (): string[] => {
      const game = new Game(lv);
      const choose = randomLegal(7);
      const out: string[] = [];
      while (game.state !== "won" && game.state !== "failed" && out.length < 50_000) {
        if (game.pendingInputs === 0 && game.state === "playing") {
          const id = choose(game);
          if (id !== null) game.send({ k: "tapCar", id });
        }
        game.step();
        out.push(snapshot(game));
      }
      return out;
    };
    expect(run()).toEqual(run());
  });
});

describe("docks in the player", () => {
  /**
   * 一列 7 辆单座车，从上到下 a b c d e g f：前 5 辆（a–e）的珠子都被下面的 g、f 挡着，发出后停满 5 个车位，
   * 第 6 辆 f 没有空车位可去，卡住。
   */
  const FULL = level(["a", "b", "c", "d", "e", "g", "f"], [["a1", "b1", "c1", "d1", "e1", "f1", "g1"]]);

  /** 依次点车（每辆等它停稳再点）；不等画面静止（静止时卡住就判失败了）。 */
  function tapAll(game: Game, ids: readonly string[]): void {
    for (const id of ids) {
      for (let i = 0; i < 20_000 && game.tapRefusal(id) !== null; i++) game.step();
      game.send({ k: "tapCar", id });
      game.step();
    }
  }
  const FIVE = ["0-0", "0-1", "0-2", "0-3", "0-4"];

  test("with every dock held a dispatch is refused (noDock) and changes nothing", () => {
    const game = new Game(FULL);
    game.drainEvents();
    tapAll(game, FIVE);
    // 列停稳后、画面静止前（车还在驶入）点第 6 辆。
    for (let i = 0; i < 20_000 && game.tapRefusal("0-5") !== "noDock"; i++) game.step();
    expect(game.state).toBe("playing");
    expect(game.session.waitingCars()).toEqual(FIVE);
    const before = JSON.stringify([
      locksOf(game.session),
      game.session.dispatched,
      game.session.docks,
      game.session.waitingCars(),
    ]);
    game.drainEvents();
    game.drainCues();
    game.send({ k: "tapCar", id: "0-5" });
    game.step();
    expect(game.drainCues().filter((c) => c.kind === "tap.rejected")).toMatchObject([
      { reason: "noDock", carId: "0-5" },
    ]);
    expect(game.drainEvents().filter((e) => e.name === "car_dispatched")).toEqual([]);
    expect(
      JSON.stringify([locksOf(game.session), game.session.dispatched, game.session.docks, game.session.waitingCars()]),
    ).toBe(before);
    expect(game.session.car("0-5").phase).toBe("column");
  });

  test("docks 0–4 are open and dock 5 is never used; A2 picks among the open ones", () => {
    const game = new Game(level(["ab"], [["a1"], ["b1"]]));
    expect(game.session.freeDocks()).toEqual([0, 1, 2, 3, 4]);
    for (const lv of solvableLevels(6)) {
      const played = new Game(asTest(lv));
      playByFrames(played, 16, following(lv.witness));
      for (const id of played.session.carIds()) expect([0, 1, 2, 3, 4]).toContain(played.session.car(id).dock);
    }
  });

  test("being stuck with every dock held fails the attempt once playback stops, and reports it once", () => {
    const game = new Game(FULL);
    tapAll(game, FIVE);
    while (game.state === "playing") game.step();
    expect(game.state).toBe("failed");
    expect(game.session.isStuck()).toBe(true);
    expect(game.presenter.playbackStopped()).toBe(true);
    const failedAt = game.tick;
    for (let i = 0; i < 10; i++) game.step();
    expect(game.drainEvents().filter((e) => e.name === "level_failed")).toEqual([
      { name: "level_failed", data: { dispatched: 5, ticks: failedAt } },
    ]);
  });
});

describe("presentation timeline", () => {
  test("endgame boost: once every column is empty, beads in flight run at twice the speed from the next tick (D2-44)", () => {
    let sawBoost = false;
    for (const lv of solvableLevels(8)) {
      const game = new Game(asTest(lv));
      const choose = following(lv.witness);
      while (game.state !== "won") {
        if (game.pendingInputs === 0 && game.state === "playing") {
          const id = choose(game);
          if (id !== null) game.send({ k: "tapCar", id });
        }
        const boosted = game.presenter.endgame();
        const before = new Map([...game.presenter.runs].map(([seq, run]) => [seq, run.covered]));
        game.step();
        for (const [seq, covered] of before) {
          const run = game.presenter.runs.get(seq);
          if (run === undefined || covered >= run.length) continue;
          const speed = DEFAULT_PLAN.beadSpeed * (boosted ? DEFAULT_PLAN.endgameBoost : 1);
          expect(run.covered - covered).toBe(Math.min(speed, run.length - covered));
          if (boosted) sawBoost = true;
        }
      }
    }
    expect(sawBoost).toBe(true);
  });

  // 每个随机关一个用例：逐拍的不变量检查是长循环，六关放进一个用例会超过单例 1 秒的软预算（ADR-0037 §6）。
  test.each(solvableLevels(6).map((lv, i) => [i, lv] as const))(
    "every tick: beads are conserved, seats never overfill, departed cars are full, what is tappable is canDispatch (level %i)",
    (i, lv) => {
      const game = new Game(asTest(lv));
      const total = lv.artwork.rows.join("").replaceAll(".", "").length;
      const choose = randomLegal(100 + i);
      for (let t = 0; t < 30_000 && game.state !== "won" && game.state !== "failed"; t++) {
        if (game.pendingInputs === 0 && game.state === "playing") {
          const id = choose(game);
          if (id !== null) game.send({ k: "tapCar", id });
        }
        game.step();
        const s = game.session;
        const p = game.presenter;
        // D2-80：每颗珠子至多锁定一次、至多跑一趟；上车的珠子数 = 跑完的趟数；锁定数 = 各车已锁之和 ≤ 总数。
        const runs = [...p.runs.values()];
        expect(new Set(s.locks.map((l) => l.r * lv.artwork.width + l.c)).size).toBe(s.locks.length);
        for (const run of runs) expect(s.locks[run.lock.seq]).toBe(run.lock);
        expect([...p.boarded.values()].reduce((a, b) => a + b, 0)).toBe(runs.filter((r) => r.done).length);
        expect(s.carIds().reduce((sum, id) => sum + s.car(id).locked, 0)).toBe(s.locks.length);
        expect(s.locks.length).toBeLessThanOrEqual(total);
        for (const id of s.carIds()) {
          const c = s.car(id);
          const onBoard = p.boarded.get(id) ?? 0;
          expect(onBoard).toBeLessThanOrEqual(c.locked); // D2-81
          expect(c.locked).toBeLessThanOrEqual(c.seats);
          if (c.phase === "departed") expect(onBoard).toBe(c.seats); // D2-83
        }
        // D2-84：队首车能点 ⇔ 规则说能发。
        for (let col = 0; col < s.n; col++) {
          const front = s.frontCar(col);
          if (front === null) continue;
          expect(game.tapRefusal(front) === null).toBe(s.canDispatch(col));
        }
      }
    },
  );

  test("a restart starts a fresh attempt and reports level_restarted then level_started", () => {
    const lv = asTest(solvableLevels(1)[0] as Level);
    const game = new Game(lv);
    game.send({ k: "tapCar", id: game.session.frontCar(0) as string });
    game.step();
    game.drainEvents();
    game.send({ k: "restart" });
    game.step();
    const events = game.drainEvents();
    expect(events.map((e) => e.name)).toEqual(["level_restarted", "level_started"]);
    expect(game.session.dispatched).toBe(0);
  });
});

describe("preview demo", () => {
  test("follows the witness to a win, then replays it", () => {
    for (const lv of solvableLevels(4)) {
      const game = new Game(asTest(lv));
      const demo = new WitnessDemo(lv.witness);
      const seen: string[] = [];
      for (let t = 0; t < 200_000 && seen.filter((n) => n === "level_won").length < 2; t++) {
        demo.before(game);
        game.step();
        for (const e of game.drainEvents()) seen.push(e.name);
      }
      expect(seen.filter((n) => n === "level_won")).toHaveLength(2);
      expect(seen).toContain("level_restarted");
      const firstWin = seen.indexOf("level_won");
      expect(seen.slice(0, firstWin).filter((n) => n === "car_dispatched")).toHaveLength(lv.witness.length);
    }
  });
});
