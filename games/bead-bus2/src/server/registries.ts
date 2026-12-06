// 出关的登记表（ADR-0027 §9，B2-0010 §3）：难度尺子。项调用的普通函数与 meta 数据在共用代码（`src/shared`，两端都用、
// 不得引用 SDK），表在这里声明；骨架按名取出项后把项（或它的 meta）传给共用算法。出画的表在 `art/` 下各自的文件里；
// 全部表经 `module.ts` 的 `registries` 列出。
import { defineRegistry, registryContract, z } from "@erp4/sdk";
import { Board, DOCKS, L2_META, preciseReadings, SplitMix64 } from "../shared/index.ts";

export const DIFFICULTY_RULER_KIND = "difficulty_ruler";

const Count = z.int().min(0);
const Rate = z.number().min(0).max(1);
const Interval = z.tuple([Rate, Rate]).readonly();
const WinRate = z.strictObject({ wins: Count, games: z.int().min(1) });
const QuickPlan = z.strictObject({
  quick: z.int().min(1),
  extra: z.int().min(1),
  sequential: z.boolean(),
  evaluations: z.int().min(1),
});
const Car = z.strictObject({
  color: z.string().length(1),
  seats: z.int().min(1),
  freeze: z.int().min(1).exactOptional(),
  pair: z.string().length(1).exactOptional(),
  mystery: z.literal(true).exactOptional(),
  tunnel: z.int().min(1).exactOptional(),
});

/**
 * 难度尺子的合同：项 = 精测读数（B2-0008 §4）——输入一关与已知的获胜见证、候选子流种子（uint64 十进制），交付结构读数、
 * 错误成本、同族玩家与模型玩家的胜率与诊断。`meta` 是指南针（快测、加测）同样要读的参数：玩家、难度区间、容差、尺度、
 * 局数与按尺寸的计划。读数名决定存下来的胜率能否互比，所以只有一项也登记（ADR-0027 §10 ②）。
 */
export const DifficultyRulerContract = registryContract({
  kind: DIFFICULTY_RULER_KIND,
  meta: z.strictObject({
    player: z.strictObject({
      depth: z.union([z.literal(1), z.literal(2)]),
      temperature: z.number().positive(),
      free_dock_weight: z.number().min(0),
    }),
    tiers: z.record(z.string(), Interval),
    tolerance: Rate,
    scale: z.number().positive(),
    games: z.strictObject({ quick: z.int().min(1), extra: z.int().min(1), precise: z.int().min(1) }),
    plans: z.strictObject({
      default: QuickPlan,
      sizes: z.partialRecord(z.enum(["s17x18", "s24x28", "s38x52"]), QuickPlan),
    }),
  }),
  input: z.strictObject({
    grid: z.strictObject({
      width: z.int().min(1),
      height: z.int().min(1),
      rows: z.array(z.string()).min(1).readonly(),
    }),
    columns: z.array(z.array(Car).readonly()).min(1).readonly(),
    witness: z.array(Count).readonly(),
    seed: z.string().regex(/^\d+$/),
  }),
  output: z.discriminatedUnion("status", [
    z.strictObject({
      status: z.literal("SOLVED"),
      readings: z.strictObject({
        dockPressure: z.int().min(1).max(DOCKS).nullable(),
        critical: Count.nullable(),
        decisions: Count.nullable(),
        fatalShare: Rate.nullable(),
        trapDepth: Count.nullable(),
        trapDepthMax: Count.nullable(),
        blindSteps: Count.nullable(),
        l1: WinRate,
        l2: WinRate,
        pGreedy: Rate.nullable(),
        pRand: Rate,
        pRandExact: z.boolean(),
        states: z.int().min(1).nullable(),
      }),
      exact: z.boolean(),
      nodes: Count,
      unknown: z.array(z.string()).readonly(),
    }),
    z.strictObject({ status: z.literal("UNSOLVABLE"), nodes: Count }),
    z.strictObject({ status: z.literal("BUDGET_EXHAUSTED"), nodes: Count }),
  ]),
  invariants: (_input, output) => {
    if (output.status !== "SOLVED") return [];
    const { l1, l2 } = output.readings;
    const problems: string[] = [];
    if (l1.games !== l2.games) problems.push(`l1 played ${l1.games} games but l2 played ${l2.games}`);
    if (l1.wins > l1.games || l2.wins > l2.games) problems.push("more wins than games");
    if (output.exact !== (output.unknown.length === 0)) problems.push("exact disagrees with the unknown list");
    return problems;
  },
  examples: [
    {
      grid: { width: 4, height: 1, rows: ["rrbb"] },
      columns: [[{ color: "r", seats: 2 }], [{ color: "b", seats: 2 }]],
      witness: [0, 1],
      seed: "1",
    },
  ],
});

export type DifficultyRulerEntry = ReturnType<typeof DifficultyRulerContract.define>;

/** 难度模型 `l2`（B2-0008 §7.1）：L2 普通玩家为裁判，同族玩家 L1 只记录。 */
const l2 = DifficultyRulerContract.define(
  { key: "l2", version: 1, title: "L2 普通玩家", meta: L2_META },
  ({ grid, columns, witness, seed }) => {
    const candidate = BigInt(seed);
    return preciseReadings(Board.of({ width: grid.width, height: grid.height, rows: grid.rows, columns }), {
      difficulty: L2_META,
      witness,
      seed: new SplitMix64(candidate).nextUint32(),
      candidate,
    });
  },
);

/**
 * 难度尺子（B2-0008 §7）：规格 `difficulty.model` 按名选用；属性 `difficulty_model` 的 ENUM 值由它生成。
 */
export const DIFFICULTY_RULERS = defineRegistry({
  title: "难度尺子",
  contract: DifficultyRulerContract,
  entries: [l2],
});
