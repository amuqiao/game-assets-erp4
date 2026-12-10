// cue 金样本（B2-0018 §9）：小夹具关卡（≤ 8×8）+ 脚本化的输入 + 测试内专用的 `GOLDEN_PLAN`（刻意取非默认值）+ 默认版面，
// 生成的 cue 一行一个、键按字典序，逐行与 `test/fixtures/golden/cues/<夹具>.jsonl` 比对。Unity 端移植时用它对拍。
// 规则有合理改动时用 `pnpm --filter @erp4/game-bead-bus2 golden:cues` 重新生成，并在提交说明里列出差异原因。
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { type CueKind, DEFAULT_LAYOUT, Game, type SessionLevel } from "../../src/shared/index.ts";
import { type Action, cueLine, drive, finish, GOLDEN_PLAN } from "./support/cue-drive.ts";
import { level } from "./support/levels.ts";

const DIR = new URL("../fixtures/golden/cues/", import.meta.url);
const MAX_BYTES = 20_000;

interface Fixture {
  readonly name: string;
  readonly lv: SessionLevel;
  readonly actions: readonly Action[];
  /** 这个夹具必须覆盖的 cue（防止金样本退化成空转）。 */
  readonly covers: readonly CueKind[];
}

const ART = ["aabb", "bbaa"];
const taps = (...cols: number[]): Action[] => cols.map((col) => ({ k: "tap", col }));
/** 一列 7 辆单座车：前 5 辆停满 5 个车位后卡住（车位压力、卡住即失败）。 */
const FULL = level(["a", "b", "c", "d", "e", "g", "f"], [["a1", "b1", "c1", "d1", "e1", "f1", "g1"]]);

const FIXTURES: readonly Fixture[] = [
  {
    name: "freeze",
    lv: level(ART, [
      ["a2", "a2"],
      ["b2f2", "b2"],
    ]),
    actions: [{ k: "try", id: "0-1" }, { k: "try", id: "1-0" }, ...taps(0), { k: "try", id: "1-0" }, ...taps(0, 1, 1)],
    covers: [
      "tap.rejected",
      "freeze.ticked",
      "freeze.thawed",
      "bead.boarded",
      "car.full",
      "dock.released",
      "level.won",
    ],
  },
  {
    name: "pair",
    lv: level(ART, [
      ["a2px", "a2"],
      ["b2", "b2px"],
    ]),
    actions: [{ k: "try", id: "0-0" }, ...taps(1, 0, 0, 1)],
    covers: ["tap.rejected", "pair.armed", "pair.disarmed", "tap.accepted", "level.won"],
  },
  {
    name: "mystery",
    lv: level(ART, [
      ["a2?", "a2"],
      ["b2", "b2?"],
    ]),
    actions: taps(0, 1, 0, 1),
    covers: ["mystery.revealed", "level.won"],
  },
  {
    name: "tunnel",
    lv: level(ART, [["a2", "b2t2", "a2", "b2"]]),
    actions: taps(0, 0, 0, 0),
    covers: ["tunnel.ticked", "tunnel.revealed", "tunnel.opened", "level.won"],
  },
  {
    // 车位停满：拒绝（没有空车位；剪影车不受理、不发 cue），卡住即失败。
    name: "refusals",
    lv: FULL,
    // 列停稳、车还没全到车位时再点第 6 辆：没有空车位（画面静止后就判失败了）。
    actions: [
      { k: "try", id: "0-6" },
      ...taps(0, 0, 0, 0, 0),
      { k: "wait", steps: 15 },
      { k: "raw", input: { k: "tapCar", id: "0-5" } },
    ],
    covers: ["tap.rejected", "level.failed"],
  },
  {
    name: "restart",
    lv: level(["ab"], [["a1"], ["b1"]]),
    actions: [...taps(0), { k: "restart" }, ...taps(0, 1)],
    covers: ["level.restarted", "level.started", "level.won"],
  },
];

describe("cue golden samples", () => {
  for (const { name, lv, actions, covers } of FIXTURES) {
    test(`fixture ${name}`, () => {
      const game = new Game(lv, { plan: GOLDEN_PLAN, layout: DEFAULT_LAYOUT });
      drive(game, actions);
      finish(game);
      const cues = game.drainCues();
      const kinds = new Set(cues.map((cue) => cue.kind));
      for (const kind of covers) expect(kinds, `${name} covers ${kind}`).toContain(kind);
      const text = `${cues.map(cueLine).join("\n")}\n`;
      expect(text.length).toBeLessThanOrEqual(MAX_BYTES);
      const file = new URL(`${name}.jsonl`, DIR);
      if (process.env.GOLDEN_UPDATE === "1") {
        mkdirSync(DIR, { recursive: true });
        writeFileSync(file, text);
        return;
      }
      expect(text).toBe(readFileSync(file, "utf8"));
    });
  }
});
