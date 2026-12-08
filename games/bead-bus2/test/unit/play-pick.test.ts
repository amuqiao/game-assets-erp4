// 任选的规则改动（B2-0002、B2-0012、B2-0018 §2.1）：进入时只检查次数、不扣；选中后排车发出时扣一次；点队首按普通发车不扣；
// 取消不扣并回到进入前的状态（从反应时间进入则回到反应时间、`reactionLeft` 保持，任选期间也不走）。
import { describe, expect, test } from "vitest";
import { type Cue, type CueKind, Game, REACTION_TICKS, Session } from "../../src/shared/index.ts";
import { level } from "./support/levels.ts";

/** 两列各两辆：位置 1 的车是可选的后排车。 */
const TWO = level(
  ["aabb", "bbaa"],
  [
    ["a2", "b2"],
    ["a2", "b2"],
  ],
);
/** 队首冻着（9 辆才解冻）卡住，位置 1 的车可选：进入反应时间，任选是出路。 */
const STUCK = level(["abc"], [["a1f9", "b1", "c1"]]);

const kinds = (cues: readonly Cue[]): CueKind[] => cues.map((c) => c.kind);
const stepWith = (game: Game, input: Parameters<Game["send"]>[0]): Cue[] => {
  game.drainCues();
  game.send(input);
  game.step();
  return game.drainCues();
};
const until = (game: Game, done: () => boolean): void => {
  for (let i = 0; i < 5_000 && !done(); i++) game.step();
  if (!done()) throw new Error("condition never held");
};

describe("pick-any: the count is spent when the car leaves", () => {
  test("entering does not spend a use; choosing a back car spends one", () => {
    const game = new Game(TWO);
    const before = game.toolsLeft("pick");
    const entered = stepWith(game, { k: "tool", tool: "pick" });
    expect(game.state).toBe("pick");
    expect(game.toolsLeft("pick")).toBe(before);
    expect(entered).toMatchObject([{ kind: "pick.entered", left: before }]);
    const chosen = stepWith(game, { k: "tapCar", id: "0-1" });
    expect(game.state).toBe("playing");
    expect(game.toolsLeft("pick")).toBe(before - 1);
    expect(chosen.filter((c) => c.kind === "tap.accepted" || c.kind === "pick.exited")).toMatchObject([
      { kind: "tap.accepted", via: "pick", carIds: ["0-1"] },
      { kind: "pick.exited", reason: "chosen" },
    ]);
  });

  test("tapping the front car in the pick mode is an ordinary dispatch and spends nothing", () => {
    const game = new Game(TWO);
    const before = game.toolsLeft("pick");
    game.send({ k: "tool", tool: "pick" });
    game.step();
    const cues = stepWith(game, { k: "tapCar", id: "0-0" });
    expect(game.state).toBe("playing");
    expect(game.toolsLeft("pick")).toBe(before);
    expect(cues.filter((c) => c.kind === "tap.accepted" || c.kind === "pick.exited")).toMatchObject([
      { kind: "tap.accepted", via: "column" },
      { kind: "pick.exited", reason: "front" },
    ]);
  });

  test("cancel leaves the pick mode without spending, and is ignored outside it", () => {
    const game = new Game(TWO);
    const before = game.toolsLeft("pick");
    expect(kinds(stepWith(game, { k: "cancelPick" }))).toEqual([]);
    game.send({ k: "tool", tool: "pick" });
    game.step();
    const cues = stepWith(game, { k: "cancelPick" });
    expect(game.state).toBe("playing");
    expect(game.session.pickMode).toBe(false);
    expect(game.toolsLeft("pick")).toBe(before);
    expect(cues).toMatchObject([{ kind: "pick.exited", reason: "cancel" }]);
    // 取消之后仍可再进入，次数没变。
    expect(kinds(stepWith(game, { k: "tool", tool: "pick" }))).toEqual(["pick.entered"]);
  });

  test("with no use left entering is refused as used, and nothing is spent", () => {
    const game = new Game(
      level(
        ["aabb", "bbaa"],
        [
          ["a1", "b1", "a1", "b1"],
          ["a1", "b1", "a1", "b1"],
        ],
      ),
    );
    for (let used = 0; used < 2; used++) {
      until(game, () => game.presenter.playbackStopped());
      stepWith(game, { k: "tool", tool: "pick" });
      const target = game.session.carIds().find((id) => game.session.isSelectableBack(id)) as string;
      stepWith(game, { k: "tapCar", id: target });
    }
    expect(game.toolsLeft("pick")).toBe(0);
    until(game, () => game.presenter.playbackStopped());
    const cues = stepWith(game, { k: "tool", tool: "pick" });
    expect(cues.filter((c) => c.kind === "tool.refused" || c.kind === "pick.entered")).toMatchObject([
      { kind: "tool.refused", tool: "pick", reason: "used" },
    ]);
    expect(game.state).not.toBe("pick");
  });
});

describe("pick-any from the reaction time", () => {
  function reaction(): Game {
    const game = new Game(STUCK);
    until(game, () => game.state === "reaction");
    return game;
  }

  test("cancel returns to the reaction time with the remaining time kept, and the clock does not run in between", () => {
    const game = reaction();
    for (let i = 0; i < 10; i++) game.step();
    const left = game.reactionLeft;
    expect(left).toBeLessThan(REACTION_TICKS);
    const cues = stepWith(game, { k: "tool", tool: "pick" });
    expect(game.state).toBe("pick");
    expect(kinds(cues)).toEqual(["pick.entered"]);
    for (let i = 0; i < 25; i++) game.step();
    expect(game.reactionLeft).toBe(left);
    const exited = stepWith(game, { k: "cancelPick" });
    expect(game.state).toBe("reaction");
    // 余量原样保留：取消这一步本身回到反应时间，④ 段时钟走一格，也只有这一格。
    expect(game.reactionLeft).toBe(left - 1);
    // 回到反应时间不再发 reaction.started / reaction.ended。
    expect(kinds(exited)).toEqual(["pick.exited"]);
    game.step();
    expect(game.reactionLeft).toBe(left - 2);
  });

  test("choosing a back car from the reaction time returns to playing and spends one use", () => {
    const game = reaction();
    const before = game.toolsLeft("pick");
    stepWith(game, { k: "tool", tool: "pick" });
    stepWith(game, { k: "tapCar", id: "0-1" });
    expect(game.state).toBe("playing");
    expect(game.toolsLeft("pick")).toBe(before - 1);
  });
});

describe("pick-any at the session level", () => {
  test("only a dispatched back car spends a use; cancel and the front car do not", () => {
    const lv = level(
      ["aabb", "bbaa"],
      [
        ["a2", "b2"],
        ["a2", "b2"],
      ],
    );
    const s = new Session(lv, { pick: 2, shuffle: 0 });
    s.settleAll();
    expect(s.enterPickAny()).toBe("done");
    expect(s.inventory.pick).toBe(2);
    s.cancelPick();
    expect(s.pickMode).toBe(false);
    expect(s.inventory.pick).toBe(2);
    expect(() => s.cancelPick()).toThrow(/outside the pick mode/);
    s.enterPickAny();
    expect(s.tapCar("0-0")).toBe("dispatched");
    expect(s.lastVia).toBe("column");
    expect(s.inventory.pick).toBe(2);
    s.settleAll();
    s.enterPickAny();
    expect(s.tapCar("1-1")).toBe("dispatched");
    expect(s.lastVia).toBe("pick");
    expect(s.inventory.pick).toBe(1);
  });
});
