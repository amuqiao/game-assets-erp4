// 会话层（B2-0002 §1、§2、§7）：5 个开放车位与 A2、车位满时的拒绝、第六车位（开 5 号）、不变量、D2-47，
// 以及会话与结算核心（求解器的推进）在同一发车序列上每步一致。
import { describe, expect, test } from "vitest";
import { type RuleCore, Session, SplitMix64, solve } from "../../src/shared/index.ts";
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

describe("docks in play (5 open + the sixth, no wait cap)", () => {
  test("docks 0–4 are open at the start; dock 5 opens only with the sixth-dock item", () => {
    const a = start(level(["ab"], [["a1"], ["b1"]]));
    expect(a.open).toEqual([true, true, true, true, true, false]);
    expect(a.freeDocks()).toEqual([0, 1, 2, 3, 4]);
  });

  test("A2 chooses the nearest free dock", () => {
    // Two columns: column 0 prefers dock 2 (colDock 0), then 1 and 3 (tie: the smaller number).
    const a = start(level(["..", "ab"], [["a1"], ["b1"]]));
    expect(tap(a, "0-0")).toBe("dispatched");
    expect(a.car("0-0").dock).toBe(2);
    const b = new Session(level(["r.", "rb"], [["r1", "r1"], ["b1"]]));
    b.tapCar("0-0");
    expect(b.car("0-0").dock).toBe(2);
    b.settleColumn(0);
    // 0-0 is still driving (holds dock 2): the next car takes the nearest other free dock.
    expect(b.tapCar("0-1")).toBe("dispatched");
    expect(b.car("0-1").dock).toBe(1);
  });

  // One column, bottom row f: a–e find no reachable bead (g and f block them) and wait on all 5 docks.
  const FULL = level(["a", "b", "c", "d", "e", "g", "f"], [["a1", "b1", "c1", "d1", "e1", "f1", "g1"]]);

  test("with 5 waiting cars every dispatch is refused (noDock) and changes nothing; the attempt is stuck", () => {
    const a = start(FULL, { pick: 0, shuffle: 0 });
    for (const id of ["0-0", "0-1", "0-2", "0-3", "0-4"]) expect(tap(a, id)).toBe("dispatched");
    expect(a.waitingCars()).toEqual(["0-0", "0-1", "0-2", "0-3", "0-4"]);
    expect(a.freeDocks()).toEqual([]);
    const before = { locks: locksOf(a), dispatched: a.dispatched, docks: [...a.docks] };
    expect(a.refusal(0)).toBe("noDock");
    expect(tap(a, "0-5")).toBe("noDock");
    expect({ locks: locksOf(a), dispatched: a.dispatched, docks: [...a.docks] }).toEqual(before);
    expect(a.isStuck()).toBe(true);
  });

  test("the sixth dock opens dock 5 and lets the attempt go on to a win", () => {
    const a = start(FULL, { pick: 0, shuffle: 0 });
    for (const id of ["0-0", "0-1", "0-2", "0-3", "0-4"]) tap(a, id);
    expect(a.sixthHelps()).toBe(true);
    expect(a.claimSixth()).toBe("done");
    expect(a.sixthHelps()).toBe(false); // already claimed: no longer a way out
    expect(a.playbackStopped()).toBe(false);
    a.completeSixth();
    expect(a.open).toEqual([true, true, true, true, true, true]);
    // f takes the bottom bead and leaves; g then frees e, d, c, b, a in turn.
    expect(tap(a, "0-5")).toBe("dispatched");
    expect(tap(a, "0-6")).toBe("dispatched");
    expect(a.isWin()).toBe(true);
  });

  test("pick-any sends a back car while a dock is free, and is refused (noDock) when all are taken", () => {
    const a = start(level(["a", "b", "c", "d", "e", "f"], [["a1", "b1", "c1", "d1", "e1", "f1"]]));
    for (const id of ["0-0", "0-1", "0-2"]) tap(a, id);
    // Front 0-3 (d); back cars 0-4 (e) and 0-5 (f, its bead is the bottom one).
    expect(a.pickRefusal("0-5")).toBeNull();
    expect(a.enterPickAny()).toBe("done");
    expect(a.tapCar("0-5")).toBe("dispatched");
    a.settleAll();
    expect(locksOf(a)).toEqual(["0-5@5,0"]);
    expect(a.columns).toEqual([["0-3", "0-4"]]);
    const b = start(FULL, { pick: 1, shuffle: 0 });
    for (const id of ["0-0", "0-1", "0-2", "0-3", "0-4"]) tap(b, id);
    expect(b.pickRefusal("0-6")).toBe("noDock");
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
        // Waiting cars never exceed the open docks.
        expect(a.waitingCars().length).toBeLessThanOrEqual(a.open.filter(Boolean).length);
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
