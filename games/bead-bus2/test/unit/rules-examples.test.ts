// D2 例 1–17（B2-0011 §1）：数据表里的例子同一张表喂给结算核心与会话；单个算法的例子各一个用例；每个例子都有标注。
import { describe, expect, test } from "vitest";
import {
  Board,
  type CarSpec,
  carId,
  chooseDock,
  exitDock,
  Game,
  RuleCore,
  SESSION_DEFAULTS,
  Session,
  SplitMix64,
} from "../../src/shared/index.ts";
import { D2_EXAMPLES, type D2Example, type Expectation } from "../fixtures/d2/examples.ts";
import { coreOf, layout, level, locksOf, start, tap } from "./support/levels.ts";

const tabled = (mark: "core+session" | "session" | "core") =>
  D2_EXAMPLES.filter((e) => e.steps !== undefined && e.mark.includes(mark));

/** 结算核心跑一个例子：只认点车；记下锁定与等待车 id（核心只给等待车序号）。 */
function runOnCore(example: D2Example): void {
  const lv = example.level as NonNullable<D2Example["level"]>;
  const core = coreOf(lv);
  const W = lv.artwork.width;
  let s = core.initial();
  let waiting: string[] = [];
  const free = new Map<string, number>();
  const locks: string[] = [];
  let dispatched = 0;
  for (const [i, step] of (example.steps ?? []).entries()) {
    if (!("tap" in step.action)) throw new Error("core examples only tap");
    const id = step.action.tap;
    const [col, index] = id.split("-").map(Number) as [number, number];
    expect(core.pointer(s, 0, col), `${example.id} step ${i}: ${id} is the front car`).toBe(index);
    const legal = core.canDispatch(s, 0, col);
    expect(legal ? "dispatched" : "refused", `${example.id} step ${i}`).toBe(
      (step.action.result ?? "dispatched") === "dispatched" ? "dispatched" : "refused",
    );
    if (legal) {
      // 双车：两辆按列号升序同发（P2-1）。
      const partner = core.pairColAt(col, index);
      const own: [number, number] = [col, index];
      const mate: [number, number] = [partner, core.pairIndexAt(col, index)];
      const group = partner < 0 ? [own] : partner < col ? [mate, own] : [own, mate];
      for (const [k, i] of group) {
        const who = carId(k, i);
        waiting.push(who);
        free.set(who, ((lv.columns[k] as readonly CarSpec[])[i] as CarSpec).seats);
      }
      dispatched += group.length;
      s = core.dispatch(s, col, {
        lock: (slot, cell) => {
          const who = waiting[slot] as string;
          free.set(who, (free.get(who) as number) - 1);
          locks.push(`${who}@${Math.floor(cell / W)},${cell % W}`);
        },
      }) as Uint8Array;
      waiting = waiting.filter((w) => (free.get(w) as number) > 0);
    }
    const e: Expectation = step.expect ?? {};
    if (e.locks) expect(locks, `${example.id} step ${i} locks`).toEqual(e.locks);
    if (e.waiting) expect(waiting, `${example.id} step ${i} waiting`).toEqual(e.waiting);
    if (e.dispatched !== undefined) expect(dispatched).toBe(e.dispatched);
    if (e.state) {
      const any = Array.from({ length: core.columns }, (_, k) => k).some((k) => core.canDispatch(s, 0, k));
      expect(core.isWin(s, 0) ? "won" : any ? "playing" : "stuck", `${example.id} step ${i} state`).toBe(e.state);
    }
  }
}

const useTool = (a: Session, tool: "pick" | "shuffle" | "sixth"): string =>
  tool === "pick" ? a.enterPickAny() : tool === "shuffle" ? a.shuffle() : a.claimSixth();

function runOnSession(example: D2Example): void {
  const lv = example.level as NonNullable<D2Example["level"]>;
  // 已复活 n 次 = 本次尝试的复活次数少 n 次。
  const reviveLimit = SESSION_DEFAULTS.reviveLimit - (example.revivesUsed ?? 0);
  const a = new Session(
    lv,
    { pick: 1, shuffle: 1, locked: example.lockedTools ?? [] },
    { ...SESSION_DEFAULTS, reviveLimit },
  );
  a.settleAll();
  for (const [i, step] of (example.steps ?? []).entries()) {
    if ("tap" in step.action)
      expect(tap(a, step.action.tap), `${example.id} step ${i}`).toBe(step.action.result ?? "dispatched");
    else if ("tool" in step.action) {
      const result = useTool(a, step.action.tool);
      a.settleAll();
      expect(result, `${example.id} step ${i} tool`).toBe(step.action.result ?? "done");
    } else {
      expect(a.revive(), `${example.id} step ${i} revive`).toBe(true);
      a.settleAll();
    }
    const e = step.expect ?? {};
    if (e.locks) expect(locksOf(a), `${example.id} step ${i} locks`).toEqual(e.locks);
    if (e.waiting) expect(a.waitingCars(), `${example.id} step ${i} waiting`).toEqual(e.waiting);
    for (const [id, dock] of Object.entries(e.docks ?? {}))
      expect(a.car(id).dock, `${example.id} step ${i} dock of ${id}`).toBe(dock);
    if (e.dispatched !== undefined) expect(a.dispatched).toBe(e.dispatched);
    if (e.state) expect(a.isWin() ? "won" : a.isStuck() ? "stuck" : "playing", `${example.id} step ${i}`).toBe(e.state);
    if (e.wayOut !== undefined) expect(a.hasWayOut(), `${example.id} step ${i} way out`).toBe(e.wayOut);
    if (e.sixthHelps !== undefined) expect(a.sixthHelps()).toBe(e.sixthHelps);
    if (e.canRevive !== undefined) expect(a.canRevive()).toBe(e.canRevive);
  }
}

describe("D2 examples table", () => {
  test("every example 1–17 is marked, and tabled examples carry steps", () => {
    expect(D2_EXAMPLES.map((e) => e.id)).toEqual(Array.from({ length: 17 }, (_, i) => i + 1));
    for (const e of D2_EXAMPLES) {
      expect(e.mark.length, `example ${e.id}`).toBeGreaterThan(0);
      if (e.mark.includes("adapted")) expect(e.note, `example ${e.id} says how it was adapted`).toBeDefined();
    }
  });

  test.each([...tabled("core+session"), ...tabled("core")].map((e) => [e.id, e] as const))(
    "example %i on the settlement core",
    (_, e) => runOnCore(e),
  );
  test.each([...tabled("core+session"), ...tabled("session")].map((e) => [e.id, e] as const))(
    "example %i on the session",
    (_, e) => runOnSession(e),
  );
});

describe("D2 examples of single algorithms", () => {
  test("example 6: A1 takes the exit nearer the dock among equal steps, and its route", () => {
    const lv = level([".x.", ".y."], [["x1"], ["y1"]]);
    const core = coreOf(lv);
    core.load(core.initial(), 0);
    const route = core.route(1, 5);
    expect(route).toEqual({
      steps: 2,
      exitCol: 2,
      path: [
        [0, 1],
        [0, 2],
        [1, 2],
      ],
    });
    expect(exitDock(2, 3, 5)).toBe(6);
    expect(exitDock(0, 3, 5)).toBe(54);
  });

  test("example 13: A2 takes the nearest free dock, the lower number on ties", () => {
    expect(chooseDock(0, 2, [0, 1, 2, 3, 4])).toBe(2);
    expect(chooseDock(0, 2, [0, 1, 3, 4])).toBe(1);
  });

  test("example 15: A4 shuffle with SplitMix64 seed 1; the SplitMix64 vectors of D2:315", () => {
    const a = start(
      level(
        ["rrrrbbbyygggg"],
        [
          ["r4", "b3"],
          ["y2", "g4"],
        ],
        "1",
      ),
    );
    const rng = new SplitMix64(1n);
    expect([rng.below(4), rng.below(3), rng.below(2)]).toEqual([1, 1, 0]);
    expect(a.shuffle()).toBe("done");
    expect(a.columns).toEqual([
      ["1-0", "0-0"],
      ["1-1", "0-1"],
    ]);
    expect(a.shufflesDone).toBe(1);
    expect(new SplitMix64(0n).next()).toBe(0xe220a8397b1dcdafn);
  });

  test("example 7 (without freeze): when the shuffle leaves every visible kind in place, A4 swaps one pair", () => {
    // Seed 21 makes Fisher–Yates return the identity on these four distinct cars.
    const a = start(
      level(
        ["rrrrbbbyygggg"],
        [
          ["r4", "b3"],
          ["y2", "g4"],
        ],
        "21",
      ),
    );
    expect(a.shuffle()).toBe("done");
    expect(a.columns).toEqual([
      ["0-1", "0-0"],
      ["1-0", "1-1"],
    ]);
    expect([a.car("0-1").phase, a.car("0-0").phase, a.car("1-0").phase]).toEqual(["moving", "moving", "column"]);
  });

  test("example 7 (R50): a frozen car does not take part in the shuffle; the A4 fallback swaps one pair of the others", () => {
    // Movable cars are r4, y2, g4 (b3 is frozen and stays); seed 1 returns the identity on three cars, so A4 swaps
    // the first visible car with the first one of a different kind: D2's expected result.
    const a = start(
      level(
        ["rrrrbbbyygggg"],
        [
          ["r4", "b3f2"],
          ["y2", "g4"],
        ],
        "1",
      ),
    );
    expect(a.shuffle()).toBe("done");
    expect(a.columns).toEqual([
      ["1-0", "0-1"],
      ["0-0", "1-1"],
    ]);
    expect(a.car("0-1").phase).toBe("column");
  });

  test("example 9: starting again puts the frozen car's remaining number back to its opening value", () => {
    const game = new Game(level(["yy", "rr"], [["r1", "r1"], ["y2f2"]]));
    const remaining = () => game.session.display("1-0");
    expect(remaining()).toMatchObject({ kind: "car", freeze: 2 });
    game.send({ k: "tapCar", id: "0-0" });
    for (let i = 0; i < 200; i++) game.step();
    expect(game.session.dispatched).toBe(1);
    expect(remaining()).toMatchObject({ freeze: 1 });
    game.send({ k: "restart" });
    game.step();
    expect(game.session.dispatched).toBe(0);
    expect(game.session.sixthOpened).toBe(false);
    expect(game.session.columns).toEqual([["0-0", "0-1"], ["1-0"]]);
    expect(remaining()).toMatchObject({ freeze: 2 });
  });

  test("example 12: the tunnel covers position 1, counts its own column's dispatches, and its covered cars are not pickable", () => {
    // Column 0: A, T (tunnel 2: covers T and C, P2-2), C; column 1: B, D, E.
    const a = start(
      level(
        ["rrggyybbbbrr"],
        [
          ["r2", "g2t2", "y2"],
          ["b2", "b2", "r2"],
        ],
        "1",
      ),
      { pick: 2, shuffle: 0 },
    );
    const car = (color: string, seats: number) => ({ kind: "car", color, seats, freeze: 0, pair: null });
    // Opening: position 1 shows the mask with the number; position 2 is a silhouette.
    expect(a.display("0-1")).toEqual({ kind: "tunnel", number: 2 });
    expect(a.display("0-2")).toEqual({ kind: "silhouette" });
    expect(a.view("0-1")).toBeNull();
    expect(tap(a, "0-0")).toBe("dispatched");
    // The mask does not block the column (D2's H8 is gone): T is at the front and revealed; C is covered with 1 left.
    expect(a.frontCar(0)).toBe("0-1");
    expect(a.display("0-1")).toEqual(car("g", 2));
    expect(a.display("0-2")).toEqual({ kind: "tunnel", number: 1 });
    // Dispatches of other columns do not count.
    expect(tap(a, "1-0")).toBe("dispatched");
    expect(a.display("0-2")).toEqual({ kind: "tunnel", number: 1 });
    // Pick-any: C is covered, so it is refused (R50); D is at position 0 now and E at position 1 is pickable.
    expect(a.enterPickAny()).toBe("done");
    expect(a.isSelectableBack("0-2")).toBe(false);
    expect(a.tapCar("0-2")).toBe("notFront");
    expect(a.isSelectableBack("1-2")).toBe(true);
    expect(a.tapCar("1-2")).toBe("dispatched");
    a.settleAll();
    // T goes: the column's count reaches the tunnel's length, the mask is gone and C is revealed at the front.
    expect(tap(a, "0-1")).toBe("dispatched");
    expect(a.display("0-2")).toEqual(car("y", 2));
  });

  test("example 16: starting again is the opening position", () => {
    const lv = level(["rb", "b."], [["r1"], ["b2"]]);
    tap(start(lv), "0-0");
    const again = start(lv);
    expect([again.dispatched, again.locks.length, again.columns, again.open[5], again.sixthOpened]).toEqual([
      0,
      0,
      [["0-0"], ["1-0"]],
      false,
      false,
    ]);
  });

  test("car ids are column-index, derived from the position (B2-0003 §1)", () => {
    expect(carId(2, 7)).toBe("2-7");
    const board = Board.of(layout(level(["ab"], [["a1"], ["b1"]])));
    expect(new RuleCore(board, { docks: 5 }).columns).toBe(2);
  });
});
