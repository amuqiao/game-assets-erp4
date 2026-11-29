// 会话层（B2-0002 §5、§7，B2-0011 §1、§3）：等待上限对玩家同样生效、锁定车位与 A2、第六车位、不变量、D2-47，
// 以及会话与结算核心（求解器的推进）在同一发车序列上每步一致。
import { describe, expect, test } from "vitest";
import { type RuleCore, Session, SplitMix64, sixthDock, solve, usableDocks } from "../../src/shared/index.ts";
import { coreOf, level, locksOf, randomLevel, start, type TestLevel, tap } from "./support/levels.ts";

const SMALL = { w: [3, 7], h: [3, 7], colors: [2, 4], columns: [1, 4], maxSeats: 4, maxCars: 14 } as const;
const randomSmall = (seed: number): TestLevel =>
  randomLevel(seed, {
    w: [...SMALL.w],
    h: [...SMALL.h],
    colors: [...SMALL.colors],
    columns: [...SMALL.columns],
    maxSeats: SMALL.maxSeats,
    maxCars: SMALL.maxCars,
  });

describe("wait capacity in play", () => {
  test("usable docks are the N = cap + 1 nearest the centre; the others are locked", () => {
    expect(usableDocks(5)).toEqual([0, 1, 2, 3, 4]);
    expect(usableDocks(4)).toEqual([0, 1, 2, 3]);
    expect(usableDocks(3)).toEqual([1, 2, 3]);
    expect(usableDocks(2)).toEqual([1, 2]);
    expect(usableDocks(1)).toEqual([2]);
    const a = start(level(["ab"], [["a1"], ["b1"]], 2));
    expect(a.open).toEqual([false, true, true, true, false, false]);
    expect(a.freeDocks()).toEqual([1, 2, 3]);
  });

  test("A2 chooses only among usable docks", () => {
    // Two columns: column 0 prefers dock 2 (colDock 0), then 1 and 3; with cap 1 only dock 2 is usable.
    const a = start(level(["..", "ab"], [["a1"], ["b1"]], 2));
    expect(tap(a, "0-0")).toBe("dispatched");
    expect(a.car("0-0").dock).toBe(2);
    const b = new Session(level(["r.", "rb"], [["r1", "r1"], ["b1"]], 2));
    b.tapCar("0-0");
    expect(b.car("0-0").dock).toBe(2);
    b.settleColumn(0);
    // 0-0 is still driving (holds dock 2): the next car takes the nearest other usable dock.
    expect(b.tapCar("0-1")).toBe("dispatched");
    expect(b.car("0-1").dock).toBe(1);
  });

  test("a dispatch that would exceed the cap is refused (waitCap) and changes nothing", () => {
    const a = start(level(["c", "b", "a", "c", "b", "a"], [["a2"], ["b2"], ["c2"]], 1));
    expect(tap(a, "0-0")).toBe("dispatched");
    const before = {
      locks: locksOf(a),
      dispatched: a.dispatched,
      order: a.order,
      docks: [...a.docks],
      waiting: [...a.waitingCars()],
    };
    expect(a.refusal(1)).toBe("waitCap");
    expect(tap(a, "1-0")).toBe("waitCap");
    expect({
      locks: locksOf(a),
      dispatched: a.dispatched,
      order: a.order,
      docks: [...a.docks],
      waiting: [...a.waitingCars()],
    }).toEqual(before);
    expect(a.car("1-0").phase).toBe("column");
    // C finds its beads behind the blue layer too: also over the cap, so the attempt is stuck.
    expect(tap(a, "2-0")).toBe("waitCap");
    expect(a.isStuck()).toBe(true);
  });

  test("being stuck counts waitCap refusals as not dispatchable; the sixth dock helps with cap + 1", () => {
    const a = start(level(["r", "r", "b"], [["r1", "r1"], ["b1"]], 1), { pick: 0, shuffle: 0 });
    a.claimSixth();
    expect(a.sixthHelps()).toBe(false); // already claimed: no longer a way out
    const b = start(level(["r", "r", "r", "b"], [["r1", "r1", "r1", "b1"]], 1), { pick: 0, shuffle: 0 });
    expect(tap(b, "0-0")).toBe("dispatched");
    expect(tap(b, "0-1")).toBe("waitCap");
    expect(b.isStuck()).toBe(true);
    expect(b.sixthHelps()).toBe(true);
    expect(b.claimSixth()).toBe("done");
    expect(b.playbackStopped()).toBe(false);
    b.completeSixth();
    expect([b.waitCapacity, b.open]).toEqual([2, [false, true, true, true, false, false]]);
    expect(tap(b, "0-1")).toBe("dispatched");
  });

  test("the sixth dock opens the locked dock nearest the centre, or dock 5 when none is locked", () => {
    expect(sixthDock([true, true, true, true, true, false])).toBe(5);
    expect(sixthDock([true, true, true, true, false, false])).toBe(4);
    expect(sixthDock([false, true, true, true, false, false])).toBe(0);
    expect(sixthDock([false, false, true, false, false, false])).toBe(1);
  });

  test("pick-any is useful only for a back car that keeps within the cap", () => {
    const a = start(level(["r", "r", "r", "b"], [["r1", "r1", "r1", "b1"]], 1));
    tap(a, "0-0");
    // Back cars: 0-2 (red, exceeds), 0-3 (blue at position 2: frees everything).
    expect(a.pickRefusal("0-2")).toBe("waitCap");
    expect(a.pickRefusal("0-3")).toBeNull();
    expect(a.enterPickAny()).toBe("done");
    expect(a.tapCar("0-2")).toBe("waitCap");
    expect(a.tapCar("0-3")).toBe("dispatched");
    a.settleAll();
    expect(locksOf(a)).toEqual(["0-3@3,0", "0-0@2,0"]);
    expect(a.columns).toEqual([["0-1", "0-2"]]);
  });
});

/** 随机合法输入：点任意车（可能被拒）、道具、复活、归还。 */
function randomInputs(a: Session, rng: SplitMix64, steps: number, check: (before: Snapshot) => void): void {
  for (let i = 0; i < steps; i++) {
    const before = snapshot(a);
    const roll = rng.below(20);
    const ids = a.columns.flat();
    if (roll < 12 && ids.length > 0) {
      const id = ids[rng.below(ids.length)] as string;
      const expected =
        a.pickMode && a.isSelectableBack(id)
          ? a.pickRefusal(id)
          : a.frontCar(a.car(id).col) === id
            ? a.refusal(a.car(id).col)
            : "notFront";
      // D2-84: what can be tapped is exactly what canDispatch / pickRefusal says.
      expect(a.tapCar(id)).toBe(expected ?? "dispatched");
    } else if (roll === 12) a.enterPickAny();
    else if (roll === 13) a.shuffle();
    else if (roll === 14) a.claimSixth();
    else if (roll === 15) a.revive();
    else a.settleAll();
    check(before);
  }
}

interface Snapshot {
  readonly dispatched: number;
}
const snapshot = (a: Session): Snapshot => ({ dispatched: a.dispatched });

describe("D2 invariants on random levels and random legal inputs", () => {
  test("D2-80..83, D2-86, D2-87 hold after every input", () => {
    for (let seed = 1; seed <= 150; seed++) {
      const lv = randomSmall(seed);
      const total = lv.artwork.rows.join("").replaceAll(".", "").length;
      const a = new Session(lv, { pick: 2, shuffle: 2 });
      randomInputs(a, new SplitMix64(BigInt(seed)), 60, (before) => {
        const locked = new Map<string, number>();
        for (const l of a.locks) locked.set(l.carId, (locked.get(l.carId) ?? 0) + 1);
        // D2-80 (settlement side): every bead is locked at most once, never more than exist.
        expect(new Set(a.locks.map((l) => `${l.r},${l.c}`)).size).toBe(a.locks.length);
        expect(a.locks.length).toBeLessThanOrEqual(total);
        for (const id of a.carIds()) {
          const c = a.car(id);
          expect(c.locked).toBe(locked.get(id) ?? 0);
          expect(c.locked).toBeLessThanOrEqual(c.seats); // D2-81
          if (c.phase === "departed") expect(c.locked).toBe(c.seats); // D2-83
        }
        const held = a.docks.filter((d) => d !== null);
        expect(new Set(held).size).toBe(held.length); // D2-82
        for (const [d, id] of a.docks.entries()) if (id !== null) expect(a.car(id).dock).toBe(d);
        expect(a.dispatched).toBeGreaterThanOrEqual(before.dispatched); // D2-86
        if (a.pickMode) expect(a.freeDocks().length).toBeGreaterThanOrEqual(1); // D2-87
        // Settled: waiting cars never exceed the current cap.
        expect(a.waitingCars().length).toBeLessThanOrEqual(a.waitCapacity);
      });
    }
  });

  test("D2-85: the same inputs replayed give the same locks, columns and docks", () => {
    for (let seed = 1; seed <= 60; seed++) {
      const lv = randomSmall(seed);
      const runs = [0, 1].map(() => {
        const a = new Session(lv, { pick: 2, shuffle: 2 });
        const trace: string[] = [];
        randomInputs(a, new SplitMix64(BigInt(seed)), 50, () => {
          trace.push(JSON.stringify([locksOf(a), a.columns, a.docks]));
        });
        return trace;
      });
      expect(runs[1]).toEqual(runs[0]);
    }
  });

  test("D2-47: the same accepted dispatch sequence locks the same beads whenever releases happen", () => {
    for (let seed = 1; seed <= 200; seed++) {
      const lv = randomSmall(seed);
      const rng = new SplitMix64(BigInt(seed) + 1000n);
      const slow = start(lv, { pick: 0, shuffle: 0 });
      const accepted: string[] = [];
      for (;;) {
        const cols = slow.dispatchableColumns();
        if (cols.length === 0) break;
        const id = slow.frontCar(cols[rng.below(cols.length)] as number) as string;
        expect(tap(slow, id)).toBe("dispatched");
        accepted.push(id);
      }
      // Fast: columns settle at once, cars arrive and leave only when a dispatch would otherwise be refused.
      const fast = start(lv, { pick: 0, shuffle: 0 });
      for (const id of accepted) {
        if (fast.tapCar(id) !== "dispatched") {
          fast.settleAll();
          expect(fast.tapCar(id), `seed ${seed}`).toBe("dispatched");
        }
        for (let col = 0; col < fast.n; col++) fast.settleColumn(col);
      }
      fast.settleAll();
      const key = (a: Session) => locksOf(a).sort();
      expect(key(fast), `seed ${seed}`).toEqual(key(slow));
      expect(fast.isWin()).toBe(slow.isWin());
    }
  });
});

/** 核心此刻的合法列。 */
const legal = (core: RuleCore, s: Uint8Array): number[] =>
  Array.from({ length: core.columns }, (_, k) => k).filter((k) => core.canDispatch(s, 0, k));

describe("the session and the solver's settlement agree step by step", () => {
  test("on witnesses and random legal sequences: dispatchable columns, locks, waiting and outcome", () => {
    let witnesses = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const lv = randomSmall(seed);
      const core = coreOf(lv);
      const solved = solve(core, { nodeBudget: 100_000 });
      const rng = new SplitMix64(BigInt(seed) + 77n);
      const sequences: number[][] = [];
      if (solved.status === "SOLVED") {
        sequences.push([...solved.witness]);
        witnesses++;
      }
      // A random legal sequence, chosen on the core.
      const random: number[] = [];
      for (let s = core.initial(); ; ) {
        const cols = legal(core, s);
        if (cols.length === 0) break;
        const col = cols[rng.below(cols.length)] as number;
        random.push(col);
        s = core.dispatch(s, col) as Uint8Array;
      }
      sequences.push(random);
      for (const moves of sequences) {
        const a = start(lv, { pick: 0, shuffle: 0 });
        let s = core.initial();
        let locks = 0;
        for (const col of moves) {
          expect(a.dispatchableColumns(), `seed ${seed}`).toEqual(legal(core, s));
          const before = core.unlockedBeads(s, 0);
          s = core.dispatch(s, col) as Uint8Array;
          expect(tap(a, a.frontCar(col) as string)).toBe("dispatched");
          locks += before - core.unlockedBeads(s, 0);
          expect(a.locks.length).toBe(locks);
          expect(a.waitingCars().map((id) => [a.car(id).color, a.freeSeats(id)])).toEqual(
            Array.from({ length: core.waitingCount(s, 0) }, (_, i) => [
              core.board.geometry.colorKeys[core.waitingColor(s, 0, i)],
              core.waitingFree(s, 0, i),
            ]),
          );
        }
        expect(a.dispatchableColumns()).toEqual(legal(core, s));
        expect(a.isWin()).toBe(core.isWin(s, 0));
      }
    }
    expect(witnesses).toBeGreaterThan(50);
  });
});
