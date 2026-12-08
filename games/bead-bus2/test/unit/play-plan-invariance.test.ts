// T1 方案无关性（B2-0018 §9）：同一个被接受的动作序列（获胜见证加一段脚本化的道具序列：重排、任选选中、取消、第六车位、
// 复活），在默认方案、学习版方案和若干固定种子的随机方案下，结局、已发辆数、按 seq 的锁定序列都相同。
// 动作序列与方案绑定（`noDock` 是否被接受取决于车位何时释放），所以驱动器在每个动作前先推进到它可受理，等不到就跳过。
import { describe, expect, test } from "vitest";
import {
  DEFAULT_LAYOUT,
  DEFAULT_PLAN,
  Game,
  LEARN_LAYOUT,
  LEARN_PLAN,
  type SessionLevel,
  SplitMix64,
  type StageLayout,
  type TimingPlan,
} from "../../src/shared/index.ts";
import { solvableLevels } from "./player/support/levels.ts";
import { type Action, drive, finish } from "./support/cue-drive.ts";
import { level } from "./support/levels.ts";

/** 每个字段在它的合法绝对区间内取值（种子固定）。 */
function randomPlan(seed: number): TimingPlan {
  const rng = new SplitMix64(BigInt(seed));
  const between = (lo: number, hi: number) => lo + rng.below(hi - lo + 1);
  return {
    carSpeed: between(8, 120),
    driveBaseTicks: between(0, 40),
    driveMaxTicks: rng.below(3) === 0 ? null : between(1, 90),
    shiftDelayTicks: between(0, 20),
    beadSpeed: between(4, 80),
    beadStartDelayTicks: between(0, 20),
    endgameBoost: between(1, 3),
    crowdSpread: rng.below(31) / 100,
    doorTicks: between(0, 90),
    departTicks: between(1, 90),
    sixthTicks: between(0, 60),
  };
}

const PLANS: readonly { name: string; plan: TimingPlan; layout: StageLayout }[] = [
  { name: "default", plan: DEFAULT_PLAN, layout: DEFAULT_LAYOUT },
  { name: "learn", plan: LEARN_PLAN, layout: LEARN_LAYOUT },
  ...[1, 2, 3, 4, 5].map((seed) => ({ name: `random ${seed}`, plan: randomPlan(seed), layout: DEFAULT_LAYOUT })),
];

/** 一次运行的结果：结局、已发辆数、锁定序列，以及被执行的动作。 */
function outcome(lv: SessionLevel, actions: readonly Action[], plan: TimingPlan, layout: StageLayout) {
  const game = new Game(lv, { plan, layout });
  const { executed } = drive(game, actions);
  finish(game);
  return {
    state: game.state,
    dispatched: game.session.dispatched,
    locks: game.session.locks.map((l) => ({ seq: l.seq, carId: l.carId, r: l.r, c: l.c })),
    executed,
  };
}

describe("the same accepted action sequence ends the same under any timing plan", () => {
  // 一列 7 辆单座车：前 5 辆停满 5 个车位后卡住，复活、第六车位、重排都有用。
  const FULL = level(["a", "b", "c", "d", "e", "g", "f"], [["a1", "b1", "c1", "d1", "e1", "f1", "g1"]]);
  const FULL_SCRIPT: Action[] = [
    ...[0, 0, 0, 0, 0].map((col): Action => ({ k: "tap", col })),
    { k: "revive" },
    { k: "tap", col: 0 },
    { k: "shuffle" },
    { k: "sixth" },
    { k: "tap", col: 0 },
    { k: "tap", col: 0 },
  ];

  test("a stuck level with revive, shuffle and the sixth dock", () => {
    const reference = outcome(FULL, FULL_SCRIPT, DEFAULT_PLAN, DEFAULT_LAYOUT);
    expect(reference.executed).toContain("revive");
    for (const { plan, layout } of PLANS) expect(outcome(FULL, FULL_SCRIPT, plan, layout)).toEqual(reference);
  });

  test.each(solvableLevels(4).map((lv, i) => [i, lv] as const))(
    "the witness with scripted tools (level %i)",
    (_, lv) => {
      const taps = lv.witness.map((col): Action => ({ k: "tap", col }));
      // 道具穿插在见证的前几步里：重排、任选选中、任选取消、第六车位，末尾再点见证剩下的列。
      const script: Action[] = [
        ...taps.slice(0, 1),
        { k: "shuffle" },
        ...taps.slice(1, 2),
        { k: "pick", exit: "choose" },
        ...taps.slice(2, 3),
        { k: "pick", exit: "cancel" },
        { k: "sixth" },
        ...taps.slice(3),
        { k: "revive" },
      ];
      const reference = outcome(lv, script, DEFAULT_PLAN, DEFAULT_LAYOUT);
      expect(reference.executed.length).toBeGreaterThan(2);
      for (const { plan, layout } of PLANS) expect(outcome(lv, script, plan, layout)).toEqual(reference);
    },
  );

  test("the witness alone wins at every plan", () => {
    for (const lv of solvableLevels(4)) {
      const script = lv.witness.map((col): Action => ({ k: "tap", col }));
      for (const { plan, layout } of PLANS) expect(outcome(lv, script, plan, layout).state).toBe("won");
    }
  });
});
