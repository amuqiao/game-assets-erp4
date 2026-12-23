// 一次尝试的规则 `Attempt`（B2-0002 §6）：点车部分等于「每次动作后归还全部即时生效」的会话（同一关、同一串随机动作，
// 每步比较可发列、卡住、胜负、可见视图、队列、等待车与锁定）；三个原语 `reorder`、`setDocks`、`revive` 的约定。
import { describe, expect, test } from "vitest";
import { Attempt, type LockEvent, Session, SplitMix64 } from "../../src/shared/index.ts";
import { level, randomLevel, sprinkleMechanisms, type TestLevel } from "./support/levels.ts";

const plain = (seed: number): TestLevel =>
  randomLevel(seed, { w: [3, 7], h: [3, 7], colors: [2, 4], columns: [1, 4], maxSeats: 4, maxCars: 14 });
/** 偶数种子撒机制（冰冻、双车、神秘、隧道），奇数种子是普通关。 */
const small = (seed: number): TestLevel => (seed % 2 === 0 ? sprinkleMechanisms(plain(seed), seed) : plain(seed));

/** 一列 7 辆单座车：前 5 辆停满 5 个车位后卡住。 */
const FULL = level(["a", "b", "c", "d", "e", "g", "f"], [["a1", "b1", "c1", "d1", "e1", "f1", "g1"]]);
const FIVE = ["0-0", "0-1", "0-2", "0-3", "0-4"];

function compare(s: Session, t: Attempt, sLocks: readonly string[], tLocks: readonly string[], at: string): void {
  expect(t.columns, at).toEqual(s.columns);
  expect(t.waitingCars(), at).toEqual(s.waitingCars());
  expect(t.dispatched, at).toBe(s.dispatched);
  expect(tLocks, at).toEqual(sLocks);
  for (const id of s.carIds()) expect(t.view(id), `${at} view ${id}`).toEqual(s.display(id));
  expect(t.dispatchable(), at).toEqual(s.dispatchableColumns());
  expect(t.isStuck(), at).toBe(s.isStuck());
  expect(t.isWon(), at).toBe(s.isWin());
}

const lockLine = (e: LockEvent): string => `${e.seq}:${e.carId}@${e.r},${e.c}`;

describe("Attempt equals the session with immediate release", () => {
  test("random levels and random taps: every judgment, view and lock matches after each tap", () => {
    let taps = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const lv = small(seed);
      const s = new Session(lv);
      const t = new Attempt(lv);
      const tLocks: string[] = [];
      const observer = { lock: (e: LockEvent) => void tLocks.push(lockLine(e)) };
      const sLocks = () => s.locks.map((l) => `${l.seq}:${l.carId}@${l.r},${l.c}`);
      const rng = new SplitMix64(BigInt(seed));
      s.settleAll();
      for (let step = 0; step < 50 && !s.isWin(); step++) {
        const at = `seed ${seed} step ${step}`;
        compare(s, t, sLocks(), tLocks, at);
        const ids = s.columns.flat();
        const id = ids[rng.below(ids.length)] as string;
        const a = s.tapCar(id);
        const b = t.tap(id, observer);
        expect(typeof b === "string" ? b : "dispatched", at).toBe(a);
        if (typeof b !== "string") expect(b.group, at).toEqual(s.lastDispatched);
        s.settleAll();
        taps++;
      }
      compare(s, t, sLocks(), tLocks, `seed ${seed} end`);
    }
    expect(taps).toBeGreaterThan(3000);
  });

  test("a tap refused by the rules leaves the attempt unchanged", () => {
    const t = new Attempt(small(7));
    const before = { columns: t.columns.map((c) => [...c]), state: t.stateBytes() };
    const back = t.columns.find((c) => c.length > 1)?.[1];
    if (back === undefined) throw new Error("level 7 has no back car");
    expect(t.tap(back)).toBe("notFront");
    expect({ columns: t.columns, state: t.stateBytes() }).toEqual(before);
  });
});

describe("reorder", () => {
  test("at the opening, reordering plain cars plays exactly like the level built in that order", () => {
    for (let seed = 1; seed <= 60; seed++) {
      const lv = plain(seed);
      const rng = new SplitMix64(BigInt(seed) + 5n);
      const t = new Attempt(lv);
      // 随机打乱全部车，按原列长分回各列。
      const ids = t.columns.flat();
      for (let i = ids.length - 1; i > 0; i--) {
        const j = rng.below(i + 1);
        [ids[i], ids[j]] = [ids[j] as string, ids[i] as string];
      }
      const columns: string[][] = [];
      let k = 0;
      for (const queue of t.columns) {
        columns.push(ids.slice(k, k + queue.length));
        k += queue.length;
      }
      t.reorder(columns);
      const specOf = (id: string) => {
        const [col, index] = id.split("-").map(Number) as [number, number];
        return lv.columns[col]?.[index] as TestLevel["columns"][number][number];
      };
      const u = new Attempt({ ...lv, columns: columns.map((queue) => queue.map(specOf)) });
      expect(t.stateBytes(), `seed ${seed}`).toEqual(u.stateBytes());
      // 之后按同样的列序点车，两边每步的判定与锁定格子相同。
      for (let step = 0; step < 40 && !t.isWon(); step++) {
        const cols = t.dispatchable();
        expect(cols, `seed ${seed} step ${step}`).toEqual(u.dispatchable());
        if (cols.length === 0) break;
        const col = cols[rng.below(cols.length)] as number;
        const cells = (a: Attempt): string[] => {
          const out: string[] = [];
          a.tap(a.frontCar(col) as string, { lock: (e) => void out.push(`${e.r},${e.c}`) });
          return out;
        };
        expect(cells(t), `seed ${seed} step ${step}`).toEqual(cells(u));
      }
      expect(t.isWon()).toBe(u.isWon());
    }
  });

  test("the cars keep their ids and follow their new column", () => {
    const t = new Attempt(
      level(
        ["abcd"],
        [
          ["a1", "b1"],
          ["c1", "d1"],
        ],
      ),
    );
    t.reorder([
      ["1-1", "0-0"],
      ["0-1", "1-0"],
    ]);
    expect(t.frontCar(0)).toBe("1-1");
    expect(t.car("0-1").col).toBe(1);
    expect(t.view("1-1")).toMatchObject({ kind: "car", color: "d" });
  });

  test("anything but a rearrangement of the cars in the columns is refused", () => {
    const t = new Attempt(
      level(
        ["abcd"],
        [
          ["a1", "b1"],
          ["c1", "d1"],
        ],
      ),
    );
    expect(() => t.reorder([["0-0", "0-1", "1-0", "1-1"]])).toThrow();
    expect(() => t.reorder([["0-0", "0-1", "1-0"], ["1-1"]])).toThrow();
    expect(() =>
      t.reorder([
        ["0-0", "0-0"],
        ["1-0", "1-1"],
      ]),
    ).toThrow();
    expect(() =>
      t.reorder([
        ["0-0", "0-1"],
        ["1-0", "9-9"],
      ]),
    ).toThrow();
  });
});

describe("setDocks", () => {
  test("one more dock lets the stuck attempt go on to a win", () => {
    const t = new Attempt(FULL);
    for (const id of FIVE) expect(t.tap(id)).toMatchObject({ group: [id] });
    expect(t.isStuck()).toBe(true);
    expect(t.tap("0-5")).toBe("noDock");
    t.setDocks(t.dockCount() + 1);
    expect(t.isStuck()).toBe(false);
    expect(t.tap("0-5")).toMatchObject({ group: ["0-5"] });
    expect(t.tap("0-6")).toMatchObject({ group: ["0-6"] });
    expect(t.isWon()).toBe(true);
  });

  test("the dock count stays within 1..slots", () => {
    const t = new Attempt(FULL);
    for (const n of [0, 7, 2.5]) expect(() => t.setDocks(n)).toThrow();
    expect(() => new Attempt(FULL, { docks: 0, slots: 6 })).toThrow();
  });
});

describe("revive", () => {
  test("locks the chosen waiting cars unblocked; the order is strictly increasing waiting indices", () => {
    const stuck = (): Attempt => {
      const t = new Attempt(FULL);
      for (const id of FIVE) t.tap(id);
      return t;
    };
    const t = stuck();
    const locks: LockEvent[] = [];
    expect(t.revive([1, 3], { lock: (e) => void locks.push(e) }).revived).toEqual(["0-1", "0-3"]);
    expect(locks.every((e) => e.unblocked)).toBe(true);
    expect(t.waitingCars()).toEqual(["0-0", "0-2", "0-4"]);
    for (const order of [[3, 1], [1, 1], [-1], [5]]) expect(() => stuck().revive(order), `${order}`).toThrow();
  });
});
