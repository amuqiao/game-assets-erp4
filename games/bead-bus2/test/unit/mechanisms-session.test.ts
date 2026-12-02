// 会话层的机制（P2-1 至 P2-5，R10–R15、R50）：发车判定的原因码与顺序、双车成组、呈现不泄露隐藏信息、道具限制（H4），
// 以及带机制的随机小关上会话与结算核心一致。D2 例表里的机制例在 `rules-examples.test.ts`。
import { describe, expect, test } from "vitest";
import {
  type CarSpec,
  type CarView,
  Game,
  mechanismOf,
  type RuleCore,
  SESSION_DEFAULTS,
  Session,
  type SessionConfig,
  SplitMix64,
  solve,
} from "../../src/shared/index.ts";
import {
  coreOf,
  level,
  locksOf,
  randomLevel,
  sprinkleMechanisms,
  start,
  type TestLevel,
  tap,
} from "./support/levels.ts";

const plain = (color: string, seats: number): CarView => ({ kind: "car", color, seats, freeze: 0, pair: null });

/** 竖排的画作：每行一颗豆子（行串的每个字符一行），底行是出口，上面的豆子被下面的挡着。 */
const tall = (colors: string): string[] => [...colors];

describe("dispatch refusal: reason codes in P2-5's order", () => {
  test("not the front car comes first, then not settled, then frozen", () => {
    const a = new Session(level(tall("xyz"), [["x1", "y1f9", "z1"]]));
    a.settleAll();
    expect(a.tapCar("0-2")).toBe("notFront");
    expect(a.tapCar("0-1")).toBe("notFront");
    expect(a.tapCar("0-0")).toBe("dispatched");
    // The frozen car moves up and is not settled yet: notSettled comes before frozen.
    expect(a.refusal(0)).toBe("notSettled");
    a.settleAll();
    expect(a.refusal(0)).toBe("frozen");
    expect(a.tapCar("0-1")).toBe("frozen");
  });

  test("frozen comes before no free dock (ERP3's known pitfall)", () => {
    // Five cars wait on all five docks (their beads are blocked by g and f); the frozen front car of column 1 says frozen.
    const a = start(level(tall("abcdegf"), [["a1", "b1", "c1", "d1", "e1"], ["f1f99"]]));
    for (const id of ["0-0", "0-1", "0-2", "0-3", "0-4"]) expect(tap(a, id)).toBe("dispatched");
    expect(a.freeDocks()).toEqual([]);
    expect(a.refusal(1)).toBe("frozen");
    expect(a.tapCar("1-0")).toBe("frozen");
  });

  test("the freeze count is every dispatched car, a pair counting two; a thawed car dispatches like a plain one", () => {
    const a = start(level(["abcd"], [["a1px"], ["b1px"], ["c1f3"], ["d1"]]));
    expect(a.refusal(2)).toBe("frozen");
    expect(tap(a, "0-0")).toBe("dispatched");
    expect(a.dispatched).toBe(2);
    expect(a.refusal(2)).toBe("frozen");
    expect(tap(a, "3-0")).toBe("dispatched");
    expect(a.refusal(2)).toBeNull();
    expect(a.display("2-0")).toEqual(plain("c", 1));
  });

  test("a pair needs both cars at the front and settled (partnerNotFront); either column gives the same answer", () => {
    const a = new Session(level(["abc"], [["a1px"], ["b1", "c1px"]]));
    a.settleAll();
    expect(a.refusal(0)).toBe("partnerNotFront");
    expect(a.tapCar("0-0")).toBe("partnerNotFront");
    expect(a.tapCar("1-1")).toBe("notFront");
    expect(a.tapCar("1-0")).toBe("dispatched");
    // The partner moved up but has not settled.
    expect(a.refusal(0)).toBe("partnerNotFront");
    expect(a.refusal(1)).toBe("notSettled");
    a.settleAll();
    expect(a.refusal(0)).toBeNull();
    expect(a.refusal(1)).toBeNull();
    expect(a.dispatchableColumns()).toEqual([0, 1]);
  });

  /** 四辆单车占 4 个车位（豆子被 e、f 挡着），剩一个空车位；列 1、2 是一对双车。 */
  const pairShort = (): Session => {
    const a = start(level(tall("abcdef"), [["a1", "b1", "c1", "d1"], ["e1px"], ["f1px"]]), { pick: 0, shuffle: 0 });
    for (const id of ["0-0", "0-1", "0-2", "0-3"]) expect(tap(a, id)).toBe("dispatched");
    return a;
  };

  test("a pair needs two free docks (noDock with one), and the sixth dock lets either column send it", () => {
    const a = pairShort();
    expect(a.freeDocks()).toHaveLength(1);
    expect(a.refusal(1)).toBe("noDock");
    expect(a.refusal(2)).toBe("noDock");
    const before = { locks: locksOf(a), dispatched: a.dispatched, docks: [...a.docks] };
    expect(a.tapCar("1-0")).toBe("noDock");
    expect({ locks: locksOf(a), dispatched: a.dispatched, docks: [...a.docks] }).toEqual(before);
    const outcome = (via: string): unknown => {
      const s = pairShort();
      s.claimSixth();
      s.completeSixth();
      expect(tap(s, via)).toBe("dispatched");
      return {
        locks: locksOf(s),
        docks: [...s.docks],
        columns: s.columns,
        dispatched: s.dispatched,
        group: s.lastDispatched,
        steps: s.dispatchSteps,
      };
    };
    const viaLeft = outcome("1-0");
    expect(viaLeft).toEqual(outcome("2-0"));
    expect(viaLeft).toMatchObject({ dispatched: 6, group: ["1-0", "2-0"], steps: 5 });
  });
});

describe("presentation never leaks hidden information (P2-3)", () => {
  // Column 0: a tunnel (T = 2) on its second car; column 1: mystery cars at positions 0 and 2 and a pair half;
  // column 2: the other pair half at position 2.
  const base = (): TestLevel =>
    level(
      ["abcd"],
      [
        ["a1", "b2t2", "c1", "d1"],
        ["a1?", "b1px", "c1?", "d2", "a1"],
        ["c1", "b1", "d1px"],
      ],
    );

  test("kinds: silhouette beyond the front two, mask with the column's number, question mark, freeze and pair link", () => {
    const a = start(base());
    expect(a.display("0-0")).toEqual(plain("a", 1));
    expect(a.display("0-1")).toEqual({ kind: "tunnel", number: 2 });
    expect(a.display("0-2")).toEqual({ kind: "silhouette" });
    expect(a.display("1-0")).toEqual({ kind: "mystery" });
    expect(a.display("1-1")).toEqual({
      kind: "car",
      color: "b",
      seats: 1,
      freeze: 0,
      pair: { side: "right", partner: null },
    });
    expect(a.display("1-2")).toEqual({ kind: "silhouette" });
    expect(a.view("1-0")).toBeNull();
    expect(a.view("0-1")).toBeNull();
    expect(a.view("0-0")).toEqual({ color: "a", seats: 1 });
  });

  test("pick-any reveals positions 0..3: a mystery car stays a question mark, a pair link names its revealed partner", () => {
    const a = start(base());
    expect(a.enterPickAny()).toBe("done");
    expect(a.display("1-2")).toEqual({ kind: "mystery" });
    expect(a.display("1-3")).toEqual(plain("d", 2));
    expect(a.display("1-4")).toEqual({ kind: "silhouette" });
    expect(a.display("0-1")).toEqual({ kind: "tunnel", number: 2 });
    // The pair partner sits at position 2 of column 2: revealed now, so the link names it.
    expect(a.display("1-1")).toMatchObject({ pair: { side: "right", partner: "2-2" } });
    expect(a.display("2-2")).toMatchObject({ pair: { side: "left", partner: "1-1" } });
  });

  test("a mystery car is revealed the moment it is dispatched", () => {
    const a = start(base());
    expect(a.display("1-0")).toEqual({ kind: "mystery" });
    expect(tap(a, "1-0")).toBe("dispatched");
    expect(a.display("1-0")).toEqual(plain("a", 1));
    expect(a.view("1-0")).toEqual({ color: "a", seats: 1 });
  });

  test("the freeze number counts down with every dispatched car and disappears at zero", () => {
    const a = start(level(["abc"], [["a1", "b1"], ["c1f2"]]));
    const freeze = () => (a.display("1-0") as { freeze: number }).freeze;
    expect(freeze()).toBe(2);
    tap(a, "0-0");
    expect(freeze()).toBe(1);
    tap(a, "0-1");
    expect(freeze()).toBe(0);
  });

  test("changing hidden cars' colours and seats leaves every display and every refusal unchanged", () => {
    const lv = base();
    const prefixes: string[][] = [[], ["0-0"], ["0-0", "2-0"], ["2-0", "2-1"], ["1-0", "0-0", "0-1"]];
    const kinds = new Set<string>();
    for (const prefix of prefixes)
      for (const pickMode of [false, true]) {
        const replay = (variant: TestLevel): Session => {
          const s = start(variant, { pick: 1, shuffle: 0 });
          for (const id of prefix) expect(tap(s, id)).toBe("dispatched");
          if (pickMode) s.enterPickAny();
          return s;
        };
        const a = replay(lv);
        const hidden = new Set(a.columns.flat().filter((id) => a.display(id).kind !== "car"));
        for (const id of hidden) kinds.add(a.display(id).kind);
        // Variant: every currently hidden car gets another colour and one more seat.
        const colors = "abcd";
        const changed: TestLevel = {
          ...lv,
          columns: lv.columns.map((cars, col) =>
            cars.map((spec, index) =>
              hidden.has(`${col}-${index}`)
                ? { ...spec, color: colors[(colors.indexOf(spec.color) + 1) % 4] as string, seats: spec.seats + 1 }
                : spec,
            ),
          ),
        };
        const b = replay(changed);
        const snapshot = (s: Session) =>
          s.columns.flat().map((id) => [id, s.display(id), s.view(id), s.isSelectableBack(id), s.pickRefusal(id)]);
        expect(snapshot(b), `prefix ${prefix.join(",")} pick ${pickMode}`).toEqual(snapshot(a));
        expect(a.dispatchableColumns()).toEqual(b.dispatchableColumns());
      }
    expect([...kinds].sort()).toEqual(["mystery", "silhouette", "tunnel"]);
  });
});

describe("item limits (H4, R50): items only move plain cars", () => {
  const FIVE = ["abcdefgh"] as const;

  test("pick-any: freeze, pair, mystery and tunnel cars, and the cars a tunnel covers, are not selectable", () => {
    const a = start(
      level(FIVE.slice(), [
        ["a1", "b1f9", "c1?", "d1"],
        ["e1", "f1px", "g1", "h1"],
        ["a1", "b1px"],
        ["c1", "d1t2", "e1", "f1"],
      ]),
    );
    const selectable = a.columns.flat().filter((id) => a.isSelectableBack(id));
    // Column 0: d. Column 1: g, h. Column 3: f (index 3 lies after the cover [1, 3)).
    expect(selectable).toEqual(["0-3", "1-2", "1-3", "3-3"]);
    expect(a.enterPickAny()).toBe("done");
    for (const id of ["0-1", "0-2", "1-1", "2-1", "3-1", "3-2"]) expect(a.tapCar(id), id).toBe("notFront");
    expect(a.tapCar("3-3")).toBe("dispatched");
  });

  test("a thawed freeze car is still not selectable", () => {
    const a = start(level(tall("abcde"), [["a1", "b1", "c1f1", "d1"], ["e1"]]));
    expect(tap(a, "1-0")).toBe("dispatched");
    expect(a.display("0-2")).toEqual({ kind: "silhouette" });
    expect(a.isSelectableBack("0-2")).toBe(false);
    expect(a.isSelectableBack("0-1")).toBe(true);
  });

  test("a tunnel's carrier is never selectable on its way to the front (counter-example: picking a carrier on the road)", () => {
    // Column: a, b, c, T (tunnel 2: covers T and e), e, f. The carrier is at position 3, 2, 1, 0 in turn.
    const a = start(level(["abcdef"], [["a1", "b1", "c1", "d1t2", "e1", "f1"]]));
    const seen: boolean[] = [];
    for (const front of ["0-0", "0-1", "0-2"]) {
      seen.push(a.isSelectableBack("0-3"), a.isSelectableBack("0-4"));
      expect(tap(a, front)).toBe("dispatched");
    }
    expect(seen).toEqual(Array(6).fill(false));
    // Beyond the cover, f is selectable as soon as it is within the revealed positions.
    expect(a.isSelectableBack("0-5")).toBe(true);
  });

  test("the cover stays on the same slots: counter-example of a mask that follows a car", () => {
    // Column 0: a, T (tunnel 2: covers T and c), c, d; columns 1 and 2: more plain cars and a pair.
    const lv = (seed: number) =>
      level(
        ["abcdefghi"],
        [
          ["a1", "b1t2", "c1", "d1"],
          ["e1", "f1px"],
          ["g1", "h1px", "i1"],
        ],
        String(seed),
      );
    const fixed = ["0-1", "1-1", "2-1"];
    let movedCovered = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const a = start(lv(seed), { pick: 0, shuffle: 1 });
      const slots = (s: Session) => s.columns.map((c) => [...c]);
      const before = slots(a);
      expect(a.shuffle(), `seed ${seed}`).toBe("done");
      a.settleAll();
      const after = slots(a);
      for (const id of fixed) expect(after.flat().indexOf(id), `seed ${seed} ${id}`).toBe(before.flat().indexOf(id));
      expect(after[0]?.[1]).toBe("0-1");
      expect(after.flat().sort()).toEqual(before.flat().sort());
      if (after[0]?.[2] !== "0-2") movedCovered += 1;
    }
    // The car under the cover's range (c, at queue position 2) does take part in the shuffle.
    expect(movedCovered).toBeGreaterThan(0);
  });

  test("a plain car swapped into the covered slot is covered too, and the number is unchanged", () => {
    // After a goes, position 1 of column 0 is c under the mask (number 1); the shuffle may put another plain car there.
    let swapped = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const a = start(
        level(
          ["abcdefg"],
          [
            ["a1", "b1t2", "c1"],
            ["d1", "e1", "f1", "g1"],
          ],
          String(seed),
        ),
        { pick: 0, shuffle: 1 },
      );
      tap(a, "0-0");
      expect(a.display("0-2")).toEqual({ kind: "tunnel", number: 1 });
      expect(a.shuffle(), `seed ${seed}`).toBe("done");
      a.settleAll();
      expect(a.columns[0]?.[0]).toBe("0-1");
      const under = a.columns[0]?.[1] as string;
      expect(a.display(under)).toEqual({ kind: "tunnel", number: 1 });
      expect(a.view(under)).toBeNull();
      if (under !== "0-2") swapped += 1;
    }
    expect(swapped).toBeGreaterThan(0);
  });

  test("counter-example: in [a, b, c(T=3), d, e, f(freeze)] picking d would slide f into the cover, so d and e are refused", () => {
    const config: SessionConfig = { ...SESSION_DEFAULTS, revealK: 6 };
    const a = new Session(
      level(
        ["abcdefgh"],
        [
          ["a1", "b1", "c1t3", "d1", "e1", "f1f6"],
          ["g1", "h1"],
        ],
      ),
      { pick: 2, shuffle: 0 },
      config,
    );
    a.settleAll();
    expect(["0-1", "0-2", "0-3", "0-4", "0-5"].map((id) => a.isSelectableBack(id))).toEqual([
      true,
      false,
      false,
      false,
      false,
    ]);
    expect(a.enterPickAny()).toBe("done");
    expect(a.tapCar("0-3")).toBe("notFront");
    expect(a.tapCar("0-4")).toBe("notFront");
    expect(a.tapCar("0-5")).toBe("notFront");
    // b is outside the cover: picking it leaves the cover on c, d, e; f does not slide in.
    expect(a.tapCar("0-1")).toBe("dispatched");
    a.settleAll();
    expect(a.columns[0]).toEqual(["0-0", "0-2", "0-3", "0-4", "0-5"]);
    expect(a.display("0-2")).toEqual({ kind: "tunnel", number: 3 });
    for (const id of ["0-0", "0-2", "0-3"]) expect(tap(a, id)).toBe("dispatched");
    // d (the last but one covered car) left: e is still under the mask, and f arrives at position 1 uncovered.
    expect(a.display("0-4")).toEqual(plain("e", 1));
    expect(a.display("0-5")).toMatchObject({ kind: "car", color: "f", freeze: 2 });
  });
});

describe("what the player may tap", () => {
  test("a silhouette is hidden, a mystery car at the front is dispatchable, a covered car is just not at the front", () => {
    const game = new Game(
      level(
        ["abcd"],
        [
          ["a1", "b1t2", "c1", "d1"],
          ["a1?", "b1"],
        ],
      ),
    );
    expect(game.tapRefusal("0-2")).toBe("hidden");
    expect(game.tapRefusal("0-1")).toBe("notFront");
    expect(game.tapRefusal("1-1")).toBe("notFront");
    expect(game.tapRefusal("1-0")).toBeNull();
    game.send({ k: "tapCar", id: "1-0" });
    game.step();
    expect(game.drainEvents().at(-1)).toMatchObject({ name: "car_dispatched", data: { car_ids: ["1-0"] } });
  });
});

/** 结算核心此刻的合法列。 */
const legal = (core: RuleCore, s: Uint8Array): number[] =>
  Array.from({ length: core.columns }, (_, k) => k).filter((k) => core.canDispatch(s, 0, k));

const SMALL = { w: [3, 7], h: [3, 7], colors: [2, 4], columns: [2, 4], maxSeats: 4, maxCars: 14 } as const;
const randomMechanical = (seed: number): TestLevel =>
  sprinkleMechanisms(
    randomLevel(seed, {
      w: [...SMALL.w],
      h: [...SMALL.h],
      colors: [...SMALL.colors],
      columns: [...SMALL.columns],
      maxSeats: SMALL.maxSeats,
      maxCars: SMALL.maxCars,
    }),
    seed,
  );

describe("random levels with mechanisms", () => {
  test("replaying inputs through the session ends where the settlement core ends", () => {
    let withMechanisms = 0;
    let pairs = 0;
    let wins = 0;
    for (let seed = 1; seed <= 250; seed++) {
      const lv = randomMechanical(seed);
      if (lv.columns.some((cars) => cars.some((c) => mechanismOf(c) !== null))) withMechanisms += 1;
      const core = coreOf(lv);
      const rng = new SplitMix64(BigInt(seed) + 77n);
      const sequences: number[][] = [];
      const solved = solve(core, { nodeBudget: 100_000 });
      if (solved.status === "SOLVED") sequences.push([...solved.witness]);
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
          expect(tap(a, a.frontCar(col) as string), `seed ${seed}`).toBe("dispatched");
          if (a.lastDispatched.length === 2) pairs += 1;
          locks += before - core.unlockedBeads(s, 0);
          expect(a.locks.length).toBe(locks);
          expect(a.dispatched).toBe(core.dispatched(s, 0));
          expect(a.waitingCars().map((id) => [a.car(id).color, a.freeSeats(id)])).toEqual(
            Array.from({ length: core.waitingCount(s, 0) }, (_, i) => [
              core.board.geometry.colorKeys[core.waitingColor(s, 0, i)],
              core.waitingFree(s, 0, i),
            ]),
          );
        }
        expect(a.dispatchableColumns()).toEqual(legal(core, s));
        expect(a.isWin()).toBe(core.isWin(s, 0));
        if (a.isWin()) wins += 1;
      }
    }
    expect(withMechanisms).toBeGreaterThan(150);
    expect(pairs).toBeGreaterThan(10);
    expect(wins).toBeGreaterThan(30);
  });

  test("random inputs including items: refusals match, mechanism cars never fall back, and no mechanism car is ever under a mask", () => {
    let picks = 0;
    let shuffles = 0;
    for (let seed = 1; seed <= 150; seed++) {
      const lv = randomMechanical(seed);
      const a = new Session(lv, { pick: 2, shuffle: 2 });
      const rng = new SplitMix64(BigInt(seed));
      const specOf = (id: string): CarSpec => a.car(id).spec;
      const mechanical = a.carIds().filter((id) => mechanismOf(specOf(id)) !== null);
      for (let step = 0; step < 70; step++) {
        const before = new Map(mechanical.map((id) => [id, [a.car(id).col, a.position(id)] as const]));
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
          const wasPick = a.pickMode;
          expect(a.tapCar(id)).toBe(expected ?? "dispatched");
          if (wasPick && expected === null) picks += 1;
        } else if (roll === 12) a.enterPickAny();
        else if (roll === 13) shuffles += a.shuffle() === "done" ? 1 : 0;
        else if (roll === 14) a.claimSixth();
        else if (roll === 15) a.revive();
        else a.settleAll();
        for (const [id, [col, position]] of before) {
          expect(a.car(id).col).toBe(col);
          const now = a.position(id);
          if (position !== null && now !== null)
            expect(now, `seed ${seed} step ${step} ${id}`).toBeLessThanOrEqual(position);
        }
        for (const id of ids) {
          const view = a.display(id);
          if (view.kind === "tunnel") expect(["tunnel", null]).toContain(mechanismOf(specOf(id)) ?? null);
          if (mechanismOf(specOf(id)) !== null) expect(a.isSelectableBack(id)).toBe(false);
        }
      }
    }
    expect(picks).toBeGreaterThan(5);
    expect(shuffles).toBeGreaterThan(20);
  });
});
