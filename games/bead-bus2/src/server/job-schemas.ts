// Job 参数与结果的 zod 合同（B2-0004、B2-0005、B2-0010）。根 Job 的参数给人填（都有中文标题）。关卡数据的结构与
// `bead-bus2-level@2` 同形（B2-0003 §1）；这里只管 Job 边界的形状，合法性与见证重放由关卡读取器负责；规格的形状在
// `spec.ts`。出关子 Job（`level_build` / `level_measure`）的参数带齐网格、车队与规格，不读来源件（B2-0010 §3）。
import { choice, evidenceRef, itemRef, z } from "@erp4/sdk";
import { DEFAULT_PLAYER, DOCKS, LEVEL_LIMITS, SEARCH_STRATEGIES, SEAT_MAX } from "../shared/index.ts";
import type { PromptStrategyName } from "./art/prompt/types.ts";
import { ART_SIZES, artSizeTitle } from "./art/sizes.ts";
import { SpecArg, SpecParams, UnreachablePolicy } from "./spec.ts";

const UINT32_MAX = 2 ** 32 - 1;
const UINT64_MAX = (1n << 64n) - 1n;

/** 32 位种子（`ctx.seed()` 同宽）。 */
export const Seed32 = z.int().min(0).max(UINT32_MAX);

/** uint64 十进制字符串（`level_seed` 与种子流的输出）。 */
export const Uint64 = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,19})$/)
  .refine((value) => BigInt(value) <= UINT64_MAX, "exceeds uint64");

const ColorKey = z.string().regex(/^[a-z]$/);
const Side = z.int().min(LEVEL_LIMITS.side.min).max(LEVEL_LIMITS.side.max);

/** 内嵌画作：调色板（单字母键 → `#rrggbb`）与行字符串（`.` 为空格）。 */
export const ArtworkGrid = z.strictObject({
  width: Side,
  height: Side,
  palette: z.record(ColorKey, z.string().regex(/^#[0-9a-f]{6}$/)),
  rows: z.array(z.string()).min(LEVEL_LIMITS.side.min).max(LEVEL_LIMITS.side.max),
});

export const Car = z.strictObject({ color: ColorKey, seats: z.int().min(1).max(SEAT_MAX) });

/** 各列车队（P1 生成不摆机制，车只有颜色与座位；合法性以关卡读取器为准）。 */
export const Columns = z.array(z.array(Car).min(1)).min(LEVEL_LIMITS.columns.min).max(LEVEL_LIMITS.columns.max);

// ---- 主题（B2-0004） ----------------------------------------------------------------------------------------------

export const THEME_TITLE_MAX = 20;
export const THEME_TEXT_MAX = 80;

export const ThemeRecordParams = z.strictObject({
  title: z.string().min(1).max(THEME_TITLE_MAX).meta({ title: "主题", description: "中文主题，如「红苹果」" }),
  subject_en: z
    .string()
    .min(1)
    .max(THEME_TEXT_MAX)
    .meta({ title: "英文主体描述", description: "进生图提示词，如 a red apple with one green leaf" }),
  style_hint: z
    .string()
    .min(1)
    .max(THEME_TEXT_MAX)
    .optional()
    .meta({ title: "风格提示", description: "可选，英文，如 cute, rounded" }),
});

// ---- 画作（B2-0005） ----------------------------------------------------------------------------------------------

const themeParam = itemRef("theme").meta({ title: "主题" });
/** 预设尺寸，选项带中文说明（B2-0005 §2）。 */
export const ArtSizeKey = choice(Object.fromEntries(ART_SIZES.map((s) => [s.key, artSizeTitle(s)])));
const sizeParam = ArtSizeKey.meta({
  title: "预设尺寸",
  description: "决定提示词模板（17×18 单主体留空，其余铺满场景）、提示词颜色数与颜色区间",
});

/** 生图张数（R36、R46）：1–4，默认 1；为 1 时不挑，准入不过即失败。 */
export const ART_CANDIDATES = { min: 1, max: 4, default: 1 } as const;

/** 提示词策略（B2-0005 §3.3）：默认大模型扩写，固定模板作对照。 */
export const PROMPT_STRATEGY_TITLES = {
  llm_expand: "大模型扩写（默认）",
  llm_expand_t03: "大模型扩写（无推理 + 温度 0.3，调优对照）",
  template: "固定模板（对照基线）",
} as const satisfies Readonly<Record<PromptStrategyName, string>>;
export const DEFAULT_PROMPT_STRATEGY: PromptStrategyName = "llm_expand";

export const ArtGenerateParams = z.strictObject({
  theme: themeParam,
  size: sizeParam,
  candidates: z.int().min(ART_CANDIDATES.min).max(ART_CANDIDATES.max).default(ART_CANDIDATES.default).meta({
    title: "生图张数",
    description: "买几张候选图（1–4，默认 1）：多张时留下颜色数多、保真分高的一张；1 张时不挑，准入不过即失败",
  }),
  prompt_strategy: choice(PROMPT_STRATEGY_TITLES).default(DEFAULT_PROMPT_STRATEGY).meta({
    title: "提示词策略",
    description: "大模型扩写：先由文本模型把主题扩写成分层场景计划再拼提示词；固定模板：按主题直接套模板（对照）",
    "x-parameter-role": "TUNING",
  }),
});

export const ArtSelectParams = z.strictObject({
  theme: themeParam,
  evidence: z
    .array(evidenceRef())
    .min(1)
    .max(ART_CANDIDATES.max)
    .meta({ title: "候选图证据", description: `已买的 1–${ART_CANDIDATES.max} 张候选图` }),
  size: sizeParam,
});

// ---- 出关（B2-0010） ----------------------------------------------------------------------------------------------

/** 候选数（R32、R35）：每个候选一个 `level_build` 子 Job。 */
export const CANDIDATES = { min: 1, max: 64, default: 1 } as const;
/** 每关产出数。 */
export const LEVEL_COUNT = { min: 1, max: 3, default: 1 } as const;
/** 每批条数。 */
export const BATCH_ENTRIES_MAX = 8;

const artworkParam = itemRef("artwork").meta({ title: "画作" });
const specParam = SpecArg.meta({
  title: "难度规格",
  description: "选择轻松、常规、难或自定义规格；三档预设在 17×18 均按入门要求生产，正式 L2 胜率决定是否命中",
});
const candidatesParam = z.int().min(CANDIDATES.min).max(CANDIDATES.max).default(CANDIDATES.default).meta({
  title: "候选数",
  description: "每关最多搜索几份候选排布（1–64，默认 1），从中挑出产出数要求的关卡；更多候选会增加计算量",
});
const countParam = z
  .int()
  .min(LEVEL_COUNT.min)
  .max(LEVEL_COUNT.max)
  .default(LEVEL_COUNT.default)
  .meta({ title: "产出数", description: "产出几件关卡（1–3，不超过候选数）" });
const onUnreachableParam = UnreachablePolicy.optional().meta({
  title: "未命中时的处理",
  description: "未命中仍产出最接近的候选，并在报告标明差距；不填沿用规格",
});
const countWithin = (p: { count: number; candidates: number }) => p.count <= p.candidates;
const COUNT_WITHIN = { message: "产出数不能多于候选数", path: ["count"] };

const PlayerParams = z
  .discriminatedUnion("strategy", [
    z
      .strictObject({
        strategy: z.literal("lookahead").meta({ title: "策略" }),
        depth: z
          .xor([z.literal(1).meta({ title: "看一步" }), z.literal(2).meta({ title: "看两步" })])
          .default(DEFAULT_PLAYER.depth)
          .meta({ title: "前瞻深度", type: "integer", description: "每次选车向前看几步，默认看两步" }),
        temperature: z.number().min(0.05).max(5).default(DEFAULT_PLAYER.temperature).meta({
          title: "选车随机程度",
          description: "0.05–5，默认 0.5；越小越偏向评分高的选择，越大越分散",
        }),
        free_dock_weight: z.number().min(0).max(10).default(DEFAULT_PLAYER.free_dock_weight).meta({
          title: "车位余量权重",
          description: "0–10，默认 1；越大越偏向保留空车位",
        }),
      })
      .meta({ title: "前瞻模拟", description: "比较后续局面评分后选车，用于搜索候选关卡" }),
    z.strictObject({ strategy: z.literal("uniform").meta({ title: "策略" }) }).meta({
      title: "随机走车（实验对照）",
      description: "从当前可发车列中等概率选一列，无额外参数",
    }),
  ])
  .meta({ type: "object" });

const ExperimentGames = z.int().min(2).max(2048);

export const LevelMakeParams = z
  .strictObject({
    artwork: artworkParam,
    spec: specParam,
    seed: Seed32.optional().meta({
      title: "种子",
      description: "不填取任务自带的种子；实际用的种子写进属性与报告，凭它与参数可复现",
    }),
    candidates: candidatesParam,
    count: countParam,
    on_unreachable: onUnreachableParam,
    player: PlayerParams.optional().meta({
      title: "搜索模拟玩家",
      description: "不填使用正式 L2 的前瞻配置；用于搜索与实验评分，档位验收始终使用固定的正式 L2",
      "x-parameter-role": "TUNING",
    }),
    sampling: z
      .strictObject({
        quick_games: z
          .int()
          .min(2)
          .max(256)
          .optional()
          .meta({ title: "快测局数", description: "2–256，默认 64；38×52 的试改先测一半，必要时补足" }),
        extra_games: z
          .int()
          .min(2)
          .max(512)
          .optional()
          .meta({ title: "加测局数", description: "2–512，默认 192；快测接近目标时追加的局数" }),
        precise_games: ExperimentGames.optional().meta({
          title: "实验精测局数",
          description: "2–2048，默认 512；正式 L2 固定使用 512 局",
        }),
      })
      .optional()
      .meta({
        title: "模拟对局预算",
        description: "控制搜索与实验评分的计算量，留空使用默认预算",
        "x-parameter-role": "TUNING",
      }),
    search: z
      .strictObject({
        strategy: choice(SEARCH_STRATEGIES)
          .optional()
          .meta({ title: "加难操作选择", description: "默认最高分优先；加权抽样用于策略对照" }),
        evaluations: z
          .int()
          .min(1)
          .max(600)
          .optional()
          .meta({ title: "每候选评估上限", description: "1–600，默认 300，38×52 默认 200" }),
        patience: z
          .int()
          .min(1)
          .max(100)
          .optional()
          .meta({ title: "换起点耐心", description: "1–100，默认 15；连续多少次评估未改善后更换起点" }),
      })
      .optional()
      .meta({
        title: "候选搜索配置",
        description: "控制如何修改基础排布与何时换起点，留空使用默认配置",
        "x-parameter-role": "TUNING",
      }),
  })
  .refine(countWithin, COUNT_WITHIN);

export const LevelsMakeParams = z
  .strictObject({
    entries: z
      .array(
        z
          .strictObject({
            artwork: artworkParam,
            spec: specParam,
            seed: Seed32.optional().meta({ title: "种子", description: "不填由批量种子推出" }),
          })
          .meta({ title: "关卡要求" }),
      )
      .min(1)
      .max(BATCH_ENTRIES_MAX)
      .meta({
        title: "各条生产要求",
        description: `每批最多 ${BATCH_ENTRIES_MAX} 条，可混合画作与规格；候选数和产出数对每条分别生效`,
      }),
    seed: Seed32.meta({ title: "批量种子", description: "没写种子的条目按它推出显式种子，重新提交得到同样的关卡" }),
    candidates: candidatesParam,
    count: countParam,
    on_unreachable: onUnreachableParam,
  })
  .refine(countWithin, COUNT_WITHIN);

/** 子 Job 的网格（合并到 N 后；只要行，调色板不参与计算）。 */
export const PlainGrid = z.strictObject({
  width: Side,
  height: Side,
  rows: z.array(z.string()).min(LEVEL_LIMITS.side.min).max(LEVEL_LIMITS.side.max),
});

const Index = z
  .int()
  .min(0)
  .max(CANDIDATES.max - 1);

/** 目标点（R32）：只有 L2 胜率（两位小数，R37）。 */
export const TargetsWire = z.strictObject({ l2_win_rate: z.number().min(0).max(1) });

/** 加难与快档估计的超参数覆盖（B2-0008 §6「优化 / 评估超参数」；不填用按尺寸的代码常量）。 */
export const HardenLimitsWire = z.strictObject({
  strategy: choice(SEARCH_STRATEGIES).optional(),
  evaluations: z.int().min(1).optional(),
  patience: z.int().min(1).optional(),
  quickBudget: z.int().min(0).optional(),
  verifyBudget: z.int().min(0).optional(),
  games: z.int().min(2).optional(),
  extraGames: z.int().min(2).optional(),
  sequential: z.boolean().optional(),
  z: z.number().min(0).optional(),
  earlyLoss: z.boolean().optional(),
});

const PlayerRunWire = z.strictObject({ config: PlayerParams, version: z.string().min(1) });

/** 一个 `level_build` 子 Job：一个候选的构造 + 受控加难 + 快档读数（B2-0010 §2 ②）。 */
export const LevelBuildParams = z.strictObject({
  index: Index.meta({ title: "候选序号" }),
  size: ArtSizeKey.meta({ title: "预设尺寸" }),
  spec: SpecParams.meta({ title: "规格", description: "子 Job 按预设尺寸解析" }),
  targets: TargetsWire.meta({ title: "目标点" }),
  grid: PlainGrid.meta({ title: "合并后的网格" }),
  fleet: z.array(Car).min(1).meta({ title: "车队" }),
  candidate_seed: Uint64.meta({ title: "候选子流种子" }),
  limits: HardenLimitsWire.optional().meta({ title: "加难上限", description: "不填用代码常量" }),
  player: PlayerRunWire.meta({ title: "搜索玩家配置" }),
});

const Count = z.int().min(0);

/** 一组模拟对局：胜局数与局数。 */
export const WinCountWire = z.strictObject({ wins: Count, games: z.int().min(1) });

const Direction = z.enum(["on", "easy", "hard"]);

/** 加难轨迹里被接受的一步（`BASE` 是起点的基础关）。 */
export const TraceStepWire = z.strictObject({
  evaluation: z.int().min(1),
  start: z.int().min(0),
  op: z.enum(["BASE", "O1", "O2", "O3", "O4"]),
  target: z.string().nullable(),
  k: z.int().min(0),
  /** 这一关的快档胜局数与局数。 */
  wins: Count,
  games: z.int().min(1),
  /** 之后当前关的可靠损失。 */
  loss: z.number().min(0),
  /** 之后当前关的加测胜率（加测过时）。 */
  extra: z.number().min(0).max(1).nullable(),
  solver_witness: z.boolean(),
});

export const LevelBuildResult = z.discriminatedUnion("status", [
  z.strictObject({
    index: Index,
    status: z.literal("BUILT"),
    layout: z.string(),
    start: z.int().min(0),
    starts: z.int().min(1),
    columns: Columns,
    witness: z
      .array(
        z
          .int()
          .min(0)
          .max(LEVEL_LIMITS.columns.max - 1),
      )
      .min(1),
    /** 快档 L2（g = 0..n−1）与加测（g = 64..255，到达时才有）。 */
    quick: WinCountWire,
    extra: WinCountWire.nullable(),
    /** 可靠损失（加测过用加测，否则快档）与方向。 */
    loss: z.number().min(0),
    direction: Direction,
    reached: z.boolean(),
    base_loss: z.number().min(0),
    evaluations: Count,
    retractions: z.strictObject({
      unsolvable: Count,
      budget_exhausted: Count,
      constraint: Count,
      loss_up: Count,
      crossed: Count,
    }),
    extra_tests: Count,
    hard_ends: Count,
    cache: z.strictObject({ visits: Count, misses: Count }),
    dock_checks: z.strictObject({ replayed: Count, solved: Count, infeasible: Count, budget: Count }),
    trace: z.array(TraceStepWire),
    violations: z.array(z.string()),
  }),
  z.strictObject({
    index: Index,
    status: z.enum(["BASE_UNBUILDABLE", "READINGS_UNKNOWN"]),
    detail: z.string(),
    evaluations: Count,
  }),
]);

/** 一个 `level_measure` 子 Job：一个候选的精测（B2-0008 §4），可选深测（基准与校准用，不进生产）。 */
export const LevelMeasureParams = z.strictObject({
  index: Index.meta({ title: "候选序号" }),
  grid: PlainGrid.meta({ title: "合并后的网格" }),
  columns: Columns.meta({ title: "各列车队" }),
  witness: z
    .array(
      z
        .int()
        .min(0)
        .max(LEVEL_LIMITS.columns.max - 1),
    )
    .min(1)
    .meta({ title: "获胜见证" }),
  seed: Uint64.meta({ title: "候选子流种子", description: "精测对局子流 measure:<g> 与随机胜率的种子由它派生" }),
  dock_limit: z.int().min(1).max(DOCKS).optional().meta({ title: "规格允许的最多车位数" }),
  official: z.strictObject({ player: PlayerRunWire, games: z.int().positive() }).meta({ title: "正式评估配置" }),
  experiment: z
    .strictObject({ player: PlayerRunWire, games: ExperimentGames })
    .optional()
    .meta({ title: "实验评估配置" }),
  deep: z
    .boolean()
    .default(false)
    .meta({ title: "深测", description: "另算 L3 与信息代价（L3、L3ᶠ 各 32 局，分钟级）；出关不用" }),
});

/** 精测读数：结构、错误成本、L1 与 L2、诊断。 */
export const PreciseWire = z.strictObject({
  dock_pressure: z.int().min(1).max(DOCKS).nullable(),
  critical: Count.nullable(),
  decisions: Count.nullable(),
  fatal_share: z.number().min(0).max(1).nullable(),
  trap_depth: Count.nullable(),
  trap_depth_max: Count.nullable(),
  blind_steps: Count.nullable(),
  l1: WinCountWire,
  l2: WinCountWire,
  p_greedy: z.number().min(0).max(1).nullable(),
  p_rand: z.number().min(0).max(1),
  p_rand_exact: z.boolean(),
  states: z.int().min(1).nullable(),
});

/** 深测读数：L3 与 L3ᶠ（同子流成对），信息代价 = L3ᶠ − L3。 */
export const DeepWire = z.strictObject({ l3: WinCountWire, l3_full: WinCountWire });

export const LevelMeasureResult = z.strictObject({
  index: Index,
  /** 求解三态；不是 SOLVED 时没有读数（不给部分值）。 */
  status: z.enum(["SOLVED", "UNSOLVABLE", "BUDGET_EXHAUSTED"]),
  readings: PreciseWire.nullable(),
  /** 求解类读数（车位压力、关键步数、决策点数、致命率、陷阱深度、盲发步数）是否全部已知。 */
  exact: z.boolean(),
  deep: DeepWire.nullable(),
  /** 独立实验胜率。正式 L2 始终在 readings.l2。 */
  experiment: WinCountWire.optional(),
  dock_proof: z
    .strictObject({
      docks: z.int().min(1).max(DOCKS),
      status: z.enum(["FEASIBLE", "INFEASIBLE", "BUDGET_EXHAUSTED"]),
      nodes: Count,
      replayed: z.boolean().optional(),
    })
    .optional(),
});
