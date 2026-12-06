// 出关的登记表（ADR-0027 §9，B2-0010 §3）：项的实现在共用代码（`src/shared`，两端都用、不得引用 SDK），表在这里声明；
// 骨架按名取出后把实现对象传给共用算法。出画的表在 `art/` 下各自的文件里；全部表经 `module.ts` 的 `registries` 列出。
import { defineRegistry, defineStrategyRegistry, strategyContract, z } from "@erp4/sdk";
import {
  beadCounts,
  type CarSpec,
  DOCKS,
  deriveFleet,
  type Grid,
  l2,
  peelCluster,
  peelRoundRobin,
  peelSeeded,
  priority,
  SplitMix64,
  weighted,
} from "../shared/index.ts";

/** 难度模型（B2-0008 §7）：规格 `difficulty.model` 按名选用；属性 `difficulty_model` 的 ENUM 值由它生成。 */
export const DIFFICULTY_MODELS = defineRegistry({ kind: "difficulty_model", title: "难度模型", entries: [l2] });

const CAR = z.strictObject({
  color: z.string().length(1),
  seats: z.int().min(1),
  freeze: z.int().min(1).exactOptional(),
  pair: z.string().length(1).exactOptional(),
  mystery: z.literal(true).exactOptional(),
  tunnel: z.int().min(1).exactOptional(),
}) satisfies z.ZodType<CarSpec>;

const exampleGrid = (rows: string[]): Grid => ({ width: rows[0]?.length ?? 0, height: rows.length, rows });
const layoutExample = (rows: string[], seatCap: number, columns: number) => {
  const grid = exampleGrid(rows);
  return { grid, fleet: deriveFleet(beadCounts(grid.rows), seatCap), columns, docks: 5 as const, perturb: false };
};

/**
 * 排布的合同（B2-0007 §2）：网格 + 车队 + 列数 → 各列车与获胜见证，或说明做不了（`fail`，构造入口换子流重试）。
 * 后置条件（列数、车队守恒、见证获胜、开局无盲车）由构造入口 `buildBase` 检查并重试，不是合同约束。
 */
const LAYOUT_CONTRACT = strategyContract({
  input: z.object({
    grid: z.custom<Grid>(),
    fleet: z.custom<readonly CarSpec[]>(),
    columns: z.int().min(1),
    docks: z.literal(DOCKS),
    perturb: z.boolean(),
  }),
  output: z.union([
    z.strictObject({ columns: z.array(z.array(CAR)), witness: z.array(z.int().min(0)) }),
    z.strictObject({ fail: z.string().min(1) }),
  ]),
  context: (seed: number) => ({ rng: new SplitMix64(BigInt(seed)) }),
  examples: [
    layoutExample(["aabb", "aabb", "ccdd"], 3, 2),
    { ...layoutExample(["abca", "bcab", "cabc", "aabb"], 2, 3), perturb: true },
  ],
});

/** 排布（R33，B2-0007 §2）：出关配置 `layout.name` 按名选用；关卡属性 `layout` 与报告记录所用排布。 */
export const LAYOUTS = defineStrategyRegistry({
  kind: "layout",
  title: "排布",
  contract: LAYOUT_CONTRACT,
  entries: [peelRoundRobin, peelCluster, peelSeeded],
});

export const DEFAULT_LAYOUT = "peel_round_robin";

/** 加难选择（B2-0007 §4）：出关配置 `search.name` 按名选用。 */
export const SEARCH_STRATEGIES = defineRegistry({
  kind: "search_strategy",
  title: "加难选择",
  entries: [priority, weighted],
});

export const DEFAULT_SEARCH = "priority";
