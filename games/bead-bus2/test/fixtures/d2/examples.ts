// D2 例 1–17（设计包 rules.md:480-502，B2-0011 §1）逐例标注：首版怎么测、跑在哪个被测对象上。期望值照 D2 与 ERP2
// `tests/unit/domain/examples.test.ts` 抄写，不在运行时读取。按发车序列表达的例子是数据（同一张表喂给结算核心与
// 会话）；其余只用到单个算法的例子在 `rules-examples.test.ts` 里按编号各写一个用例。
//
// 标注：
//   core+session  数据表，结算核心与会话各跑一遍
//   session       数据表或专门用例，只在会话层（道具、复活、重新开始）
//   core          专门用例，单个算法（A1、A2、A4）；带 `steps` 的只在结算核心跑数据表
//   adapted       实现修订：原例拆开测（机制部分随机制上线，其余部分单独成用例）
//   mechanic      依赖机制（冰冻、双车、神秘、隧道），随机制上线
//   player        呈现时间线与 tick 循环（速度、反应时间与浮窗），在试玩器块（3D）
import type { TapResult } from "../../../src/shared/index.ts";
import { level, type TestLevel } from "../../unit/support/levels.ts";

export type Mark = "core+session" | "session" | "core" | "adapted" | "mechanic" | "player";

export type Action = { readonly tap: string; readonly result?: TapResult } | { readonly revive: true };

export interface Expectation {
  /** 本次尝试到此为止的全部锁定，按锁定先后，「车@行,列」。 */
  readonly locks?: readonly string[];
  readonly dispatched?: number;
  /** 等待车（停靠中未坐满），按发车先后。 */
  readonly waiting?: readonly string[];
  readonly state?: "won" | "stuck" | "playing";
  readonly wayOut?: boolean;
  readonly sixthHelps?: boolean;
  readonly canRevive?: boolean;
}

export interface Step {
  readonly action: Action;
  readonly expect?: Expectation;
}

export interface D2Example {
  readonly id: number;
  readonly d2: string;
  readonly title: string;
  readonly mark: readonly Mark[];
  readonly note?: string;
  /** 数据表形态的例子：关卡、道具（默认任选与重排各 1、全部解锁）、复活已用次数与逐步期望。 */
  readonly level?: TestLevel;
  readonly lockedTools?: readonly ("pick" | "shuffle" | "sixth")[];
  readonly revivesUsed?: number;
  readonly steps?: readonly Step[];
}

const FIVE_RED_SPLIT = level(
  ["r", "r", "r", "r", "r", "b"],
  [
    ["r1", "r1", "r1"],
    ["r1", "r1", "b1"],
  ],
);

export const D2_EXAMPLES: readonly D2Example[] = [
  {
    id: 1,
    d2: "D2-05",
    title: "A3 先发优先、锁定即开路、每锁一颗从最先发出的车重找",
    mark: ["core+session"],
    level: level(["rb", "b."], [["r1"], ["b2"]]),
    steps: [
      { action: { tap: "0-0" }, expect: { locks: [], waiting: ["0-0"], dispatched: 1, state: "playing" } },
      {
        action: { tap: "1-0" },
        expect: { locks: ["1-0@1,0", "0-0@0,0", "1-0@0,1"], waiting: [], dispatched: 2, state: "won" },
      },
    ],
  },
  {
    id: 2,
    d2: "D2-20、D2-47",
    title: "冰冻计数；车位不影响锁定",
    mark: ["core", "mechanic"],
    note: "D2-47 另由随机属性测试覆盖",
    level: level(["yy", "rr"], [["r1", "r1"], ["y2f2"]]),
    steps: [
      { action: { tap: "1-0", result: "frozen" }, expect: { locks: [], dispatched: 0 } },
      { action: { tap: "0-0" }, expect: { locks: ["0-0@1,0"], dispatched: 1, state: "playing" } },
      { action: { tap: "0-1" }, expect: { locks: ["0-0@1,0", "0-1@1,1"], dispatched: 2 } },
      {
        action: { tap: "1-0" },
        expect: { locks: ["0-0@1,0", "0-1@1,1", "1-0@0,0", "1-0@0,1"], dispatched: 3, state: "won" },
      },
    ],
  },
  {
    id: 3,
    d2: "D2-21",
    title: "双车同发计 2、A2 并列取小、冰冻被拒",
    mark: ["core", "mechanic"],
    note: "车位号（A2）在会话层测",
    level: level(["rbg"], [["r1px"], ["b1px"], ["g1f2"]]),
    steps: [
      { action: { tap: "2-0", result: "frozen" }, expect: { dispatched: 0 } },
      { action: { tap: "1-0" }, expect: { locks: ["0-0@0,0", "1-0@0,1"], dispatched: 2, waiting: [] } },
      { action: { tap: "2-0" }, expect: { locks: ["0-0@0,0", "1-0@0,1", "2-0@0,2"], dispatched: 3, state: "won" } },
    ],
  },
  { id: 4, d2: "D2-22", title: "神秘车按真实颜色锁定、驶入未揭晓时豆子不起身", mark: ["mechanic", "player"] },
  {
    id: 5,
    d2: "D2-20",
    title: "冰冻卡住时复活无用、无出路，直接失败",
    mark: ["mechanic"],
    note: "无机制的「直接失败」见例 14",
  },
  { id: 6, d2: "D2-06", title: "A1 同步数取 exitDock 近的出口；路线", mark: ["core"] },
  {
    id: 7,
    d2: "D2-20、D2-13",
    title: "未解冻的车不参与重排，A4 回退交换",
    mark: ["mechanic", "adapted"],
    note: "冰冻部分随机制上线；A4 回退交换用无机制的关卡与使洗牌落回原样的种子（21）单独测",
  },
  {
    id: 8,
    d2: "D2-11",
    title: "复活不受阻挡锁定最先发出的 3 辆",
    mark: ["session"],
    note: "D2 原文：发出 5 辆红车占满 5 个车位后卡住（v2 无等待上限，B2-0002 §1）",
    level: FIVE_RED_SPLIT,
    steps: [
      { action: { tap: "0-0" } },
      { action: { tap: "0-1" } },
      { action: { tap: "0-2" } },
      { action: { tap: "1-0" } },
      {
        action: { tap: "1-1" },
        expect: { locks: [], waiting: ["0-0", "0-1", "0-2", "1-0", "1-1"], dispatched: 5 },
      },
      {
        action: { tap: "1-2", result: "noDock" },
        expect: { dispatched: 5, state: "stuck", sixthHelps: true, canRevive: true, wayOut: true },
      },
      { action: { revive: true }, expect: { locks: ["0-0@4,0", "0-1@3,0", "0-2@2,0"], waiting: ["1-0", "1-1"] } },
      {
        action: { tap: "1-2" },
        expect: {
          locks: ["0-0@4,0", "0-1@3,0", "0-2@2,0", "1-2@5,0", "1-0@1,0", "1-1@0,0"],
          waiting: [],
          dispatched: 6,
          state: "won",
        },
      },
    ],
  },
  { id: 9, d2: "D2-17", title: "重新开始回到开局（冰冻关）", mark: ["mechanic"], note: "无机制的同一规则见例 16" },
  {
    id: 10,
    d2: "D2-43、D2-44",
    title: "beadSpeed",
    mark: ["player"],
    note: "首版不做速度升级与 ×2（B2-0009 §3）；收尾加速按 D2 在 `test/unit/player/game.test.ts`「endgame boost」逐 tick 测",
  },
  {
    id: 11,
    d2: "D2-10",
    title: "浮窗期间反应时间与 ×2 不走",
    mark: ["player"],
    note: "首版没有关内浮窗与 ×2；反应时间 180 tick 与道具演出期间停走在 `test/unit/player/game.test.ts` 测",
  },
  { id: 12, d2: "D2-23", title: "隧道停在第二排挡列、全场计数、打开后前移停稳才可发", mark: ["mechanic"] },
  { id: 13, d2: "D2-04", title: "A2 单车取最近，同距取小", mark: ["core"] },
  {
    id: 14,
    d2: "D2-10",
    title: "没有任何出路时直接失败（只有普通车）",
    mark: ["session"],
    note: "D2 原文：5 辆红车占满车位、蓝车发不出；道具未解锁、复活用完，无出路",
    level: FIVE_RED_SPLIT,
    lockedTools: ["pick", "shuffle", "sixth"],
    revivesUsed: 2,
    steps: [
      { action: { tap: "0-0" } },
      { action: { tap: "0-1" } },
      { action: { tap: "0-2" } },
      { action: { tap: "1-0" } },
      { action: { tap: "1-1" }, expect: { waiting: ["0-0", "0-1", "0-2", "1-0", "1-1"] } },
      {
        action: { tap: "1-2", result: "noDock" },
        expect: { dispatched: 5, state: "stuck", wayOut: false, canRevive: false },
      },
    ],
  },
  { id: 15, d2: "D2-13", title: "A4 重排（只有普通车，SplitMix64 种子 1）", mark: ["core", "session"] },
  { id: 16, d2: "D2-17", title: "重新开始回到开局（普通车）", mark: ["session"] },
  { id: 17, d2: "D2-10", title: "隧道挡列 + 车位满时开第六车位再任选是出路", mark: ["mechanic"] },
];
