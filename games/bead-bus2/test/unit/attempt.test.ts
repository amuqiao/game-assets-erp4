// 一次尝试的规则 `Attempt`（B2-0002 §6）等于「每次动作后归还全部即时生效」的会话：同一关、同一串随机动作，每步比较
// 全部判定（可发列、任选 / 重排 / 第六车位 / 复活有没有用、卡住、胜负）、可见视图、队列、等待车与锁定。
import { describe, expect, test } from "vitest";
import { Attempt, type LockEvent, Session, SplitMix64 } from "../../src/shared/index.ts";
import { randomLevel, sprinkleMechanisms, type TestLevel } from "./support/levels.ts";

const plain = (seed: number): TestLevel =>
  randomLevel(seed, { w: [3, 7], h: [3, 7], colors: [2, 4], columns: [1, 4], maxSeats: 4, maxCars: 14 });
/** 偶数种子撒机制（冰冻、双车、神秘、隧道），奇数种子是普通关。 */
const small = (seed: number): TestLevel => (seed % 2 === 0 ? sprinkleMechanisms(plain(seed), seed) : plain(seed));

function compare(s: Session, t: Attempt, sLocks: readonly string[], tLocks: readonly string[], at: string): void {
  expect(t.columns, at).toEqual(s.columns);
  expect(t.waitingCars(), at).toEqual(s.waitingCars());
  expect(t.dispatched, at).toBe(s.dispatched);
  expect(t.pickMode, at).toBe(s.pickMode);
  expect(tLocks, at).toEqual(sLocks);
  for (const id of s.carIds()) expect(t.view(id), `${at} view ${id}`).toEqual(s.display(id));
  expect(t.dispatchable(), at).toEqual(s.dispatchableColumns());
  expect(t.pickUseful(), at).toBe(s.pickUseful());
  expect(t.canAct(), at).toBe(s.canAct());
  expect(t.shuffleUseful(), at).toBe(s.canShuffle());
  expect(t.extraDockUseful(), at).toBe(s.sixthHelps());
  expect(t.reviveUseful(), at).toBe(s.canRevive());
  expect(t.isStuck(), at).toBe(s.isStuck());
  expect(t.isWon(), at).toBe(s.isWin());
}

describe("Attempt equals the session with immediate release", () => {
  test("random levels and random actions: every judgment, view and lock matches after each action", () => {
    let actions = 0;
    const done = { pick: 0, shuffle: 0, sixth: 0, revive: 0 };
    for (let seed = 1; seed <= 200; seed++) {
      const lv = small(seed);
      const s = new Session(lv, { pick: 99, shuffle: 99 });
      const t = new Attempt(lv);
      const tLocks: string[] = [];
      const observer = { lock: (e: LockEvent) => void tLocks.push(`${e.seq}:${e.carId}@${e.r},${e.c}`) };
      const sLocks = () => s.locks.map((l) => `${l.seq}:${l.carId}@${l.r},${l.c}`);
      const rng = new SplitMix64(BigInt(seed));
      s.settleAll();
      for (let step = 0; step < 50; step++) {
        const at = `seed ${seed} step ${step}`;
        compare(s, t, sLocks(), tLocks, at);
        const roll = rng.below(20);
        const ids = s.columns.flat();
        if (roll < 13 && ids.length > 0) {
          const id = ids[rng.below(ids.length)] as string;
          const a = s.tapCar(id);
          const b = t.tap(id, observer);
          expect(typeof b === "string" ? b : "dispatched", at).toBe(a);
          if (typeof b !== "string") expect(b.group, at).toEqual(s.lastDispatched);
          if (typeof b !== "string" && b.via === "pick") done.pick++;
        } else if (roll === 13) expect(t.enterPick(), at).toBe(s.enterPickAny());
        else if (roll === 14 && s.pickMode) {
          s.cancelPick();
          t.cancelPick();
        } else if (roll === 15) {
          s.leavePickIfEmpty();
          t.leavePickIfEmpty();
        } else if (roll === 16) {
          const a = s.shuffle();
          const b = t.shuffle();
          expect(b === "noTarget" ? b : "done", at).toBe(a);
          if (a === "done") done.shuffle++;
        } else if (roll === 17) {
          const a = s.claimSixth();
          expect(t.openExtraDock(), at).toBe(a);
          if (a === "done") done.sixth++;
        } else if (roll === 18) {
          const a = s.revive();
          expect(t.revive(undefined, observer) !== null, at).toBe(a);
          if (a) done.revive++;
        }
        s.settleAll();
        actions++;
        if (s.isWin()) break;
      }
      compare(s, t, sLocks(), tLocks, `seed ${seed} end`);
    }
    expect(actions).toBeGreaterThan(3000);
    // 每种道具与复活都真的生效过（不是空跑）。
    for (const [kind, n] of Object.entries(done)) expect(n, kind).toBeGreaterThan(0);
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
