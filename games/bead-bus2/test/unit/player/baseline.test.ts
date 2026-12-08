// T6 重构基线（B2-0018 §9）：在若干夹具关卡（含四种机制）上，用固定输入脚本跑 `Game`，逐 tick 记录「车位置、珠子位置、
// 阶段、关卡状态」并折成每 tick 一个 32 位哈希，与 `test/fixtures/golden/baseline/` 里的记录逐 tick 比对。
// 记录在 B2-0018 重构之前、用旧的 `TIMING` 与 `stage.ts` 常量录下；重构后注入同样的方案与版面，必须逐 tick 一致。
// 方案在这里写死（不随 `DEFAULT_PLAN` 的调整变动）；一次性的特征测试，不随规则改动重录（`BASELINE_UPDATE=1` 只在重构前用旧代码用过）。
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { DEFAULT_LAYOUT, Game, SplitMix64, type TimingPlan } from "../../../src/shared/index.ts";
import { level, randomLevel, sprinkleMechanisms, type TestLevel } from "../support/levels.ts";

const DIR = new URL("../../fixtures/golden/baseline/", import.meta.url);
const MAX_TICKS = 1800;

/** 重构前 `TIMING` 的值（`driveAwayTicks` 即 `departTicks`）。 */
const BASELINE_PLAN: TimingPlan = {
  carSpeed: 48,
  driveBaseTicks: 0,
  driveMaxTicks: null,
  shiftDelayTicks: 0,
  beadSpeed: 22,
  beadStartDelayTicks: 0,
  endgameBoost: 2,
  crowdSpread: 0.15,
  doorTicks: 14,
  departTicks: 30,
  sixthTicks: 30,
};

interface Fixture {
  readonly name: string;
  readonly lv: TestLevel;
  readonly seed: number;
}

const small = (seed: number, columns: [number, number]) =>
  randomLevel(seed, { w: [3, 5], h: [3, 5], colors: [2, 3], columns, maxSeats: 3, maxCars: 9 });

const FIXTURES: readonly Fixture[] = [
  { name: "plain", lv: small(11, [3, 3]), seed: 1 },
  { name: "plain-wide", lv: small(23, [4, 5]), seed: 2 },
  // 四种机制各一：冰冻、双车、神秘、隧道。
  {
    name: "freeze",
    lv: level(
      ["abcd", "abcd", "abcd"],
      [
        ["a2", "b2f2", "c2"],
        ["d2", "a2", "b2"],
        ["c2", "d2"],
      ],
    ),
    seed: 3,
  },
  {
    name: "pair",
    lv: level(
      ["abcd", "abcd", "abcd"],
      [
        ["a2px", "b2", "c2"],
        ["d2px", "a2", "b2"],
        ["c2", "d2"],
      ],
    ),
    seed: 4,
  },
  {
    name: "mystery",
    lv: level(
      ["abcd", "abcd", "abcd"],
      [
        ["a2?", "b2", "c2"],
        ["d2", "a2?", "b2"],
        ["c2", "d2"],
      ],
    ),
    seed: 5,
  },
  {
    name: "tunnel",
    lv: level(
      ["abcd", "abcd", "abcd"],
      [
        ["a2", "b2t2", "c2", "d2"],
        ["d2", "a2", "b2"],
        ["c2", "d2"],
      ],
    ),
    seed: 6,
  },
  { name: "sprinkled-a", lv: sprinkleMechanisms(small(31, [3, 4]), 7), seed: 7 },
  { name: "sprinkled-b", lv: sprinkleMechanisms(small(47, [3, 4]), 8), seed: 8 },
];

const fnv = (text: string): string => {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, "0");
};

/** 一个 tick 之后的可见状态：关卡状态、每辆车的阶段与位置、每颗在途珠子的位置。 */
function record(game: Game): string {
  const p = game.presenter;
  const s = game.session;
  return JSON.stringify([
    game.tick,
    game.state,
    game.reactionLeft,
    s.docks,
    s.carIds().map((id) => [id, s.car(id).phase, p.carPoint(id)]),
    [...p.runs.values()].map((run) => [run.lock.seq, p.beadPoint(run), run.done]),
    [...p.boarded],
  ]);
}

/** 固定输入脚本：种子固定的随机合法点按，隔一段时间用一次道具，复活交替「接受、放弃」。 */
function drive(lv: TestLevel, seed: number): string[] {
  const game = new Game(lv, { plan: BASELINE_PLAN, layout: DEFAULT_LAYOUT });
  const rng = new SplitMix64(BigInt(seed));
  const out: string[] = [];
  let offers = 0;
  while (game.state !== "won" && game.state !== "failed" && out.length < MAX_TICKS) {
    if (game.state === "revive") game.send({ k: offers++ % 2 === 0 ? "revive" : "giveUp" });
    else if (game.pendingInputs === 0 && game.state === "pick") {
      const back = game.session
        .carIds()
        .find((id) => game.session.isSelectableBack(id) && game.tapRefusal(id) === null);
      if (back !== undefined) game.send({ k: "tapCar", id: back });
    } else if (game.pendingInputs === 0 && (game.state === "playing" || game.state === "reaction")) {
      const roll = rng.below(12);
      if (roll === 0) game.send({ k: "tool", tool: (["pick", "shuffle", "sixth"] as const)[rng.below(3)] as never });
      else {
        const fronts = game.session.columns.flatMap((column) => (column[0] === undefined ? [] : [column[0]]));
        const id = fronts.length === 0 ? undefined : fronts[rng.below(fronts.length)];
        if (id !== undefined && (roll < 8 || game.tapRefusal(id) === null)) game.send({ k: "tapCar", id });
      }
    }
    game.step();
    out.push(record(game));
  }
  return out;
}

describe("refactor baseline: per-tick cars, beads, phases and state at the default plan and layout", () => {
  for (const { name, lv, seed } of FIXTURES) {
    test(`fixture ${name}`, () => {
      const records = drive(lv, seed);
      const hashes = records.map(fnv).join("");
      const file = new URL(`${name}.json`, DIR);
      if (process.env.BASELINE_UPDATE === "1") {
        mkdirSync(DIR, { recursive: true });
        writeFileSync(file, `${JSON.stringify({ ticks: records.length, hashes })}\n`);
        expect(hashes.length).toBeLessThanOrEqual(20_000);
        return;
      }
      const golden = JSON.parse(readFileSync(file, "utf8")) as { ticks: number; hashes: string };
      expect(records.length).toBe(golden.ticks);
      for (let i = 0; i < records.length; i++)
        if (hashes.slice(i * 8, i * 8 + 8) !== golden.hashes.slice(i * 8, i * 8 + 8))
          throw new Error(`tick ${i + 1} differs: ${records[i]}`);
    });
  }
});
