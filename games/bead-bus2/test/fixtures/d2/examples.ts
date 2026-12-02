// D2 例 1–17（设计包 rules.md:480-502，B2-0011 §1）逐例标注：首版怎么测、跑在哪个被测对象上。期望值照 D2 与 ERP2
// `tests/unit/domain/examples.test.ts` 抄写，不在运行时读取。按发车序列表达的例子是数据（同一张表喂给结算核心与
// 会话）；其余只用到单个算法的例子在 `rules-examples.test.ts` 里按编号各写一个用例。
//
// 标注：
//   core+session  数据表，结算核心与会话各跑一遍
//   session       数据表或专门用例，只在会话层（道具、复活、重新开始）
//   core          专门用例，单个算法（A1、A2、A4）；带 `steps` 的只在结算核心跑数据表
//   adapted       实现修订：原例拆开测（无机制的部分单独成用例）
//   player        呈现时间线与 tick 循环（速度、反应时间与浮窗），在试玩器块（3D）
// 机制例（2、3、4、5、7、9、12、17）按 P2 的新语义改写（README「P2 机制」P2-1 至 P2-5，裁定 R10–R15、R50）：与 D2 原文
// 不同处在各例的 `note` 里写明依据。
import type { ItemResult, TapResult, Tool } from "../../../src/shared/index.ts";
import { level, type TestLevel } from "../../unit/support/levels.ts";

export type Mark = "core+session" | "session" | "core" | "adapted" | "player";

export type Action =
  | { readonly tap: string; readonly result?: TapResult }
  | { readonly tool: Tool; readonly result?: ItemResult }
  | { readonly revive: true };

export interface Expectation {
  /** 本次尝试到此为止的全部锁定，按锁定先后，「车@行,列」。 */
  readonly locks?: readonly string[];
  readonly dispatched?: number;
  /** 等待车（停靠中未坐满），按发车先后。 */
  readonly waiting?: readonly string[];
  /** 车 → 车位号（只在会话层查，车位属于会话）。 */
  readonly docks?: Readonly<Record<string, number>>;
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
    mark: ["core+session"],
    note: "D2-47 另由随机属性测试覆盖；点冰冻车被拒的原因码是 frozen（P2-5）",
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
    mark: ["core+session"],
    note: "两辆按列号升序各自选车位（P2-1）；车位号（A2）只在会话层查，D2 原文：双车进 (1, 2)、绿车进 3 号",
    level: level(["rbg"], [["r1px"], ["b1px"], ["g1f2"]]),
    steps: [
      { action: { tap: "2-0", result: "frozen" }, expect: { dispatched: 0 } },
      {
        action: { tap: "1-0" },
        expect: { locks: ["0-0@0,0", "1-0@0,1"], dispatched: 2, waiting: [], docks: { "0-0": 1, "1-0": 2 } },
      },
      {
        action: { tap: "2-0" },
        expect: { locks: ["0-0@0,0", "1-0@0,1", "2-0@0,2"], dispatched: 3, state: "won", docks: { "2-0": 3 } },
      },
    ],
  },
  {
    id: 4,
    d2: "D2-22",
    title: "神秘车按真实颜色锁定；发车即揭晓，别的车的豆子照常起身",
    mark: ["core+session"],
    note: "R11 删除 D2 的 H6（驶入未揭晓时豆子不起身）与「到达车位时揭晓」：发车那一刻揭晓，之后与普通车相同；列中的问号呈现在 `mechanisms-session.test.ts`",
    level: level(["rr", "rr"], [["r2?"], ["r2"]]),
    steps: [
      { action: { tap: "0-0" }, expect: { locks: ["0-0@1,0", "0-0@1,1"], dispatched: 1, state: "playing" } },
      {
        action: { tap: "1-0" },
        expect: { locks: ["0-0@1,0", "0-0@1,1", "1-0@0,0", "1-0@0,1"], dispatched: 2, state: "won" },
      },
    ],
  },
  {
    id: 5,
    d2: "D2-20",
    title: "冰冻卡住时复活无用、无出路，直接失败",
    mark: ["session"],
    note: "无机制的「直接失败」见例 14；冰冻车被点的原因码是 frozen",
    level: level(["r", "b", "r"], [["r2", "b1f2"]]),
    steps: [
      {
        action: { tap: "0-0" },
        expect: {
          locks: ["0-0@2,0"],
          dispatched: 1,
          state: "stuck",
          wayOut: false,
          sixthHelps: false,
          canRevive: false,
        },
      },
      { action: { tap: "0-1", result: "frozen" }, expect: { dispatched: 1 } },
    ],
  },
  { id: 6, d2: "D2-06", title: "A1 同步数取 exitDock 近的出口；路线", mark: ["core"] },
  {
    id: 7,
    d2: "D2-20、D2-13",
    title: "冰冻车不参与重排，A4 回退交换",
    mark: ["session"],
    note: "R50：重排只在普通车之间交换、机制车原位不动（D2 原文只限未解冻的冰冻车，新语义解冻后也不动）；用例在 `rules-examples.test.ts`。无机制的回退交换另用种子 21 单独测",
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
  {
    id: 9,
    d2: "D2-17",
    title: "重新开始回到开局（冰冻关）",
    mark: ["session"],
    note: "冰冻剩余数回到开局值（D2-88）；无机制的同一规则见例 16；用例在 `rules-examples.test.ts`",
  },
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
  {
    id: 12,
    d2: "D2-23",
    title: "隧道遮住位置 1、本列第一排发车计数、数字归零后遮罩消失",
    mark: ["session"],
    note: "R13、R15、P2-2 改写 D2 原文：隧道是位置区间 [p, p + T) 上的遮罩，不装车、不挡列（删除 H8：位置 0 不空），数字只数本列的发车（原文数全场 dispatched）；任选受 R50 限制，区间内的车不可选；用例在 `rules-examples.test.ts`",
  },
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
  {
    id: 17,
    d2: "D2-10",
    title: "车位满、列中有隧道载车时，开第六车位再任选是出路",
    mark: ["session"],
    note: "新语义重设（R50、P2-2）：隧道不挡列，载车不可任选；任选的是载车后面、区间外的普通车 X（载车 T 数字 1，只遮它自己）。D2 原文的 X 在被遮的位置 2 上",
    level: level(
      ["r", "r", "r", "r", "r", "r", "b"],
      [
        ["r1", "r1t1", "b1"],
        ["r1", "r1", "r1", "r1"],
      ],
    ),
    steps: [
      { action: { tap: "0-0" } },
      { action: { tap: "1-0" } },
      { action: { tap: "1-1" } },
      { action: { tap: "1-2" } },
      {
        action: { tap: "1-3", result: "dispatched" },
        expect: {
          locks: [],
          waiting: ["0-0", "1-0", "1-1", "1-2", "1-3"],
          dispatched: 5,
          state: "stuck",
          sixthHelps: true,
          wayOut: true,
        },
      },
      { action: { tool: "pick", result: "noTarget" } },
      { action: { tap: "0-2", result: "notFront" } },
      { action: { tool: "sixth" } },
      { action: { tool: "pick" } },
      {
        action: { tap: "0-2" },
        expect: {
          locks: ["0-2@6,0", "0-0@5,0", "1-0@4,0", "1-1@3,0", "1-2@2,0", "1-3@1,0"],
          waiting: [],
          dispatched: 6,
          state: "playing",
        },
      },
      {
        action: { tap: "0-1" },
        expect: {
          locks: ["0-2@6,0", "0-0@5,0", "1-0@4,0", "1-1@3,0", "1-2@2,0", "1-3@1,0", "0-1@0,0"],
          dispatched: 7,
          state: "won",
        },
      },
    ],
  },
];
