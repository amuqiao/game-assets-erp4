// D2 例 1–17（B2-0011 §1）：数据表里的例子同一张表喂给结算核心与会话；单个算法的例子各一个用例；每个例子都有标注。
import { describe, expect, test } from "vitest";
import {
  Attempt,
  Board,
  type CarSpec,
  carId,
  chooseDock,
  exitDock,
  Game,
  type LockEvent,
  RuleCore,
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

function runOnSession(example: D2Example): void {
  const lv = example.level as NonNullable<D2Example["level"]>;
  const a = start(lv);
  for (const [i, step] of (example.steps ?? []).entries()) {
    expect(tap(a, step.action.tap), `${example.id} step ${i}`).toBe(step.action.result ?? "dispatched");
    const e = step.expect ?? {};
    if (e.locks) expect(locksOf(a), `${example.id} step ${i} locks`).toEqual(e.locks);
    if (e.waiting) expect(a.waitingCars(), `${example.id} step ${i} waiting`).toEqual(e.waiting);
    for (const [id, dock] of Object.entries(e.docks ?? {}))
      expect(a.car(id).dock, `${example.id} step ${i} dock of ${id}`).toBe(dock);
    if (e.dispatched !== undefined) expect(a.dispatched).toBe(e.dispatched);
    if (e.state) expect(a.isWin() ? "won" : a.isStuck() ? "stuck" : "playing", `${example.id} step ${i}`).toBe(e.state);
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

  test("example 15: the SplitMix64 vectors of D2:315 (the shuffle itself is game-side)", () => {
    const rng = new SplitMix64(1n);
    expect([rng.below(4), rng.below(3), rng.below(2)]).toEqual([1, 1, 0]);
    expect(new SplitMix64(0n).next()).toBe(0xe220a8397b1dcdafn);
  });

  test("example 8: revive locks the chosen waiting cars unblocked, the earliest first, then locks normally", () => {
    const ex = D2_EXAMPLES.find((e) => e.id === 8) as D2Example;
    const t = new Attempt(ex.level as NonNullable<D2Example["level"]>);
    const locks: string[] = [];
    const observer = { lock: (e: LockEvent) => void locks.push(`${e.carId}@${e.r},${e.c}`) };
    for (const id of ["0-0", "0-1", "0-2", "1-0", "1-1"]) expect(t.tap(id, observer)).toMatchObject({ group: [id] });
    expect(t.isStuck()).toBe(true);
    expect(t.revive([0, 1, 2], observer).revived).toEqual(["0-0", "0-1", "0-2"]);
    expect(locks).toEqual(["0-0@4,0", "0-1@3,0", "0-2@2,0"]);
    expect(t.waitingCars()).toEqual(["1-0", "1-1"]);
    expect(t.tap("1-2", observer)).toMatchObject({ group: ["1-2"] });
    expect(locks).toEqual(["0-0@4,0", "0-1@3,0", "0-2@2,0", "1-2@5,0", "1-0@1,0", "1-1@0,0"]);
    expect(t.isWon()).toBe(true);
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
    expect(game.session.columns).toEqual([["0-0", "0-1"], ["1-0"]]);
    expect(remaining()).toMatchObject({ freeze: 2 });
  });

  test("example 12: the tunnel covers position 1 and counts its own column's dispatches", () => {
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
    // T goes: the column's count reaches the tunnel's length, the mask is gone and C is revealed at the front.
    expect(tap(a, "0-1")).toBe("dispatched");
    expect(a.display("0-2")).toEqual(car("y", 2));
  });

  test("example 16: starting again is the opening position", () => {
    const lv = level(["rb", "b."], [["r1"], ["b2"]]);
    tap(start(lv), "0-0");
    const again = start(lv);
    expect([again.dispatched, again.locks.length, again.columns]).toEqual([0, 0, [["0-0"], ["1-0"]]]);
  });

  test("car ids are column-index, derived from the position (B2-0003 §1)", () => {
    expect(carId(2, 7)).toBe("2-7");
    const board = Board.of(layout(level(["ab"], [["a1"], ["b1"]])));
    expect(new RuleCore(board, { docks: 5 }).columns).toBe(2);
  });
});
