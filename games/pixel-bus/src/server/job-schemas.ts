// Job 参数与结果的 zod 合同（B2-0004、B2-0005、B2-0010）。根 Job 的参数给人填（都有中文标题）。关卡数据的结构与
// `pixel-bus-level@2` 同形（B2-0003 §1）；这里只管 Job 边界的形状，合法性与见证重放由关卡读取器负责；规格的形状在
// `spec.ts`。出关子 Job（`level_build` / `level_measure`）的参数带齐网格、车队与规格，不读来源件（B2-0010 §3）。
import { choice, itemRef, z } from "@erp4/sdk";
import { DOCKS, LEVEL_LIMITS, PALETTE_KEY_PATTERN, SEAT_MAX } from "../shared/index.ts";
import { PICK_CRAFTS } from "./art/pick-craft.ts";
import { KnobParams, knobProblems } from "./art/procedural/knobs.ts";
import { ART_CRAFT_SIZES, ART_SIZES, artSizeByKey, artSizeTitle, resolveArtSize } from "./art/sizes.ts";
import { LEVEL_USAGES } from "./level-usage.ts";
import { SpecArg, SpecParams } from "./spec.ts";

const UINT32_MAX = 2 ** 32 - 1;
const UINT64_MAX = (1n << 64n) - 1n;

/** 32 位种子（`ctx.seed()` 同宽）。 */
export const Seed32 = z.int().min(0).max(UINT32_MAX);

/** uint64 十进制字符串（`level_seed` 与种子流的输出）。 */
export const Uint64 = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,19})$/)
  .refine((value) => BigInt(value) <= UINT64_MAX, "exceeds uint64");

const ColorKey = z.string().regex(PALETTE_KEY_PATTERN);
const Side = z.int().min(LEVEL_LIMITS.side.min).max(LEVEL_LIMITS.side.max);

/** 内嵌画作：调色板（单字母键 → `#rrggbb`）与行字符串（`.` 为空格）。 */
export const ArtworkGrid = z.strictObject({
  width: Side,
  height: Side,
  palette: z.record(ColorKey, z.string().regex(/^#[0-9a-f]{6}$/)),
  rows: z.array(z.string()).min(LEVEL_LIMITS.side.min).max(LEVEL_LIMITS.side.max),
});

export const Car = z.strictObject({ color: ColorKey, seats: z.int().min(1).max(SEAT_MAX) });

/** 关卡里的车：颜色、座位与可选的机制字段（B2-0003 §2；取值的合法性以关卡读取器为准）。 */
export const LevelCar = Car.extend({
  freeze: z.int().min(1).exactOptional(),
  pair: ColorKey.exactOptional(),
  mystery: z.literal(true).exactOptional(),
  tunnel: z.int().min(1).exactOptional(),
});

/** 各列车队（带机制字段；合法性以关卡读取器为准）。 */
export const Columns = z.array(z.array(LevelCar).min(1)).min(LEVEL_LIMITS.columns.min).max(LEVEL_LIMITS.columns.max);

// ---- 画作（B2-0005） ----------------------------------------------------------------------------------------------

/** 画作名称（中文）的长度上限。 */
export const ART_TITLE_MAX = 20;
/** 预设尺寸，选项带中文说明（B2-0005 §2）。 */
export const ArtSizeKey = choice(Object.fromEntries(ART_SIZES.map((s) => [s.key, artSizeTitle(s)])));
/** 程序生图的候选数与产出数（B2-0016 §5）。 */
export const PROCEDURAL_CANDIDATES = { min: 1, max: 16, default: 4 } as const;
export const PROCEDURAL_COUNT = { default: 2 } as const;
/** 抽象程序画登记的画幅。 */
export const PROCEDURAL_SIZES = ART_CRAFT_SIZES.art_procedural;

/**
 * 程序生图（B2-0016 §5）：候选参数（尺寸、候选数、种子与结构旋钮）+ 选择参数（产出数、挑选规则）。旋钮可给定值、区间
 * 或不填，区间与不填时按候选由种子抽。
 */
export const ArtProceduralParams = z
  .strictObject({
    size: choice(
      Object.fromEntries(PROCEDURAL_SIZES.map((key) => [key, artSizeTitle(resolveArtSize(key, "SCENE"))])),
    ).meta({
      title: "预设尺寸",
      description: "按所选画幅原生绘制铺满色块，颜色范围取画幅，区域与描边默认随画幅调整",
    }),
    candidates: z
      .int()
      .min(PROCEDURAL_CANDIDATES.min)
      .max(PROCEDURAL_CANDIDATES.max)
      .default(PROCEDURAL_CANDIDATES.default)
      .meta({
        title: "候选数",
        description: `出几张候选（${PROCEDURAL_CANDIDATES.min}–${PROCEDURAL_CANDIDATES.max}，默认 ${PROCEDURAL_CANDIDATES.default}）；加候选数不改前面的候选`,
      }),
    seed: Seed32.optional().meta({
      title: "种子",
      description: "同参数同种子同图；不填取任务自带的种子，实际用的种子写进名称与报告",
    }),
    ...KnobParams,
    count: z
      .int()
      .min(1)
      .default(PROCEDURAL_COUNT.default)
      .meta({
        title: "产出数",
        description: `从候选里挑出几张落成画作（不超过候选数，默认 ${PROCEDURAL_COUNT.default}）`,
      }),
    pick_craft: PICK_CRAFTS.choice()
      .default("admitted")
      .meta({ title: "挑选规则", description: "按评估结果怎么挑；默认「准入 → 序号小」（标定期画面区间还没有依据）" }),
  })
  .superRefine((p, issue) => {
    if (p.count > p.candidates)
      issue.addIssue({ code: "custom", path: ["count"], message: `产出数 ${p.count} 超过候选数 ${p.candidates}` });
    const size = artSizeByKey(p.size);
    for (const message of knobProblems(p, size)) issue.addIssue({ code: "custom", path: ["regions"], message });
    if (p.colors !== undefined) {
      const [min, max] = typeof p.colors === "number" ? [p.colors, p.colors] : p.colors;
      if (min < size.colors.min || max > size.colors.max)
        issue.addIssue({
          code: "custom",
          path: ["colors"],
          message: `${size.title} 的颜色须在 ${size.colors.min}–${size.colors.max} 之间`,
        });
    }
    const cells = (p.symmetry === "none" ? size.width : Math.ceil(size.width / 2)) * size.height;
    const maxRegions = typeof p.regions === "number" ? p.regions : p.regions?.[1];
    if (maxRegions !== undefined && maxRegions > cells)
      issue.addIssue({ code: "custom", path: ["regions"], message: `区域数 ${maxRegions} 超过可用网格 ${cells}` });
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
  description: "选择启蒙、轻松、常规、难或机制教学，或自定义规格；尺寸不会改变所选目标，精测胜率与硬约束共同验收",
});
const mechanismsParam = choice({ none: "无机制", light: "轻机制", medium: "中机制", heavy: "重机制" })
  .default("none")
  .meta({
    title: "机制密度",
    description:
      "在难度规格上叠加机制：轻、中、重三种机制密度按本关车数换算名额，由种子分给四种机制；规格本身已带机制（含教学规格）时不能再选，尺寸不会静默删除所选机制",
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
const usageParam = choice(LEVEL_USAGES).default("production").meta({
  title: "用途",
  description: "准备进游戏选正式制作，调难度或自测选实验，用竞品画作做比较选竞品对照；写进关卡，之后不能改",
});
/** 出关配置（B2-0010 §4）：参数组，省略即默认；多写或写错字段在受理时拒收。 */
export const MakeConfigParams = z.strictObject({
  stop: z
    .strictObject({
      evaluations: z
        .int()
        .min(1)
        .max(600)
        .optional()
        .meta({ title: "每候选评估上限", description: "1–600；默认取难度模型（l2：300，38×52 为 200）" }),
      patience: z
        .int()
        .min(1)
        .max(100)
        .optional()
        .meta({ title: "换起点耐心", description: "1–100，默认 15；连续多少次评估未显著改进后更换起点" }),
    })
    .optional()
    .meta({ title: "停止规则" }),
  games: z
    .strictObject({
      quick: z
        .int()
        .min(2)
        .max(256)
        .optional()
        .meta({ title: "快测局数", description: "2–256；默认取难度模型（l2：64，38×52 先测一半）" }),
      extra: z
        .int()
        .min(2)
        .max(512)
        .optional()
        .meta({ title: "加测局数", description: "2–512；默认取难度模型（l2：192），快测到达目标点时追加" }),
    })
    .optional()
    .meta({ title: "快测局数", description: "精测局数属难度模型定义，不可覆盖" }),
});

const countWithin = (p: { count: number; candidates: number }) => p.count <= p.candidates;
const COUNT_WITHIN = { message: "产出数不能多于候选数", path: ["count"] };

export const LevelMakeParams = z
  .strictObject({
    artwork: artworkParam,
    spec: specParam,
    mechanisms: mechanismsParam,
    seed: Seed32.optional().meta({
      title: "随机种子",
      description: "用于复现排车结果。留空时工作台为预检和正式生产选用相同种子，实际值记入报告。",
      "x-parameter-role": "TUNING",
    }),
    candidates: candidatesParam,
    count: countParam,
    usage: usageParam,
    config: MakeConfigParams.optional().meta({
      title: "出关配置",
      description: "怎么做：停止规则与快测局数；留空全部取默认",
      "x-parameter-role": "TUNING",
    }),
  })
  .refine(countWithin, COUNT_WITHIN)
  .meta({
    "x-preflight": {
      tool: "level_preflight",
      input: "artwork",
      bytes: "png_base64",
      fields: ["spec", "mechanisms", "seed"],
    },
  });

export const LevelsMakeParams = z
  .strictObject({
    entries: z
      .array(
        z
          .strictObject({
            artwork: artworkParam,
            spec: specParam,
            mechanisms: mechanismsParam,
            seed: Seed32.optional().meta({ title: "种子", description: "不填由批量种子推出" }),
            usage: usageParam,
          })
          .meta({ title: "关卡要求" }),
      )
      .min(1)
      .max(BATCH_ENTRIES_MAX)
      .meta({
        title: "画作与难度清单",
        description: `每批最多 ${BATCH_ENTRIES_MAX} 条，可混合画作与规格；候选数和产出数对每条分别生效`,
      }),
    seed: Seed32.meta({
      title: "随机种子",
      description: "为未指定种子的条目生成独立种子，使用相同清单与种子可复现结果。",
      "x-parameter-role": "TUNING",
    }),
    candidates: candidatesParam,
    count: countParam,
  })
  .refine(countWithin, COUNT_WITHIN)
  .meta({
    "x-preflight": {
      tool: "level_preflight",
      input: "artwork",
      bytes: "png_base64",
      fields: ["spec", "mechanisms", "seed"],
      rows: "entries",
    },
  });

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

/** 登记组件的名与版本（子 Job 按名从登记表取，入口不核对版本，B2-0010 §2）。 */
const ComponentRef = z.strictObject({ name: z.string().min(1), version: z.int().min(1) });

/** 一个 `level_build` 子 Job：一个候选的构造 + 受控加难 + 快测（B2-0010 §2 ②）。 */
export const LevelBuildParams = z.strictObject({
  index: Index.meta({ title: "候选序号" }),
  size: ArtSizeKey.meta({ title: "预设尺寸" }),
  spec: SpecParams.meta({ title: "规格", description: "子 Job 按预设尺寸解析" }),
  target: z.number().min(0).max(1).meta({ title: "目标点", description: "难度模型胜率的目标点" }),
  grid: PlainGrid.meta({ title: "合并后的网格" }),
  fleet: z.array(Car).min(1).meta({ title: "车队" }),
  candidate_seed: Uint64.meta({ title: "候选子流种子" }),
  model: ComponentRef.extend({ quick: z.int().min(2), extra: z.int().min(2) }).meta({
    title: "难度模型与快测预算",
    description: "玩家、ε 与 s、是否序贯由子 Job 按名从登记表取",
  }),
  config: z
    .strictObject({
      stop: z.strictObject({ evaluations: z.int().min(1), patience: z.int().min(1) }),
    })
    .meta({ title: "生效配置（构造与加难部分）" }),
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
  /** 这一关的快测胜局数与局数。 */
  wins: Count,
  games: z.int().min(1),
  /** 之后当前关的可靠损失。 */
  loss: z.number().min(0),
  /** 之后当前关的加测胜率（加测过时）。 */
  extra: z.number().min(0).max(1).nullable(),
  solver_witness: z.boolean(),
});

/**
 * 一条撤回记录（元组，控体积）：[评估序号, 起点, 操作, 原因序号, 快测胜局数, 快测局数]；原因序号对应
 * `RETRACT_REASONS`（0 无解、1 预算用完、2 违反硬约束、3 损失上升、4 越过目标）；没跑快测时胜局数与局数为 null。
 */
export const RetractedWire = z.tuple([
  z.int().min(1),
  z.int().min(0),
  z.enum(["BASE", "O1", "O2", "O3", "O4"]),
  z.int().min(0).max(4),
  Count.nullable(),
  z.int().min(1).nullable(),
]);

const MechanismKindWire = z.enum(["freeze", "pair", "mystery", "tunnel"]);
const CarAt = z.strictObject({ car: Count, col: Count, pos: Count });

/** 交出起点的机制摆放明细（B2-0010 §5 ③）。 */
export const MechanismDetailWire = z.strictObject({
  /** 名额区间与抽到的名额。 */
  slots: z.tuple([Count, Count]),
  drawn: Count,
  /** 四种机制按固定顺序：分到、摆上、摆不上的原因。 */
  kinds: z.array(
    z.strictObject({ kind: MechanismKindWire, wanted: Count, placed: Count, reason: z.string().nullable() }),
  ),
  /** 逐个机制（双车一对一条）：载车、开局位置与参数。 */
  items: z.array(
    z.strictObject({
      kind: MechanismKindWire,
      ...CarAt.shape,
      window: Count.nullable(),
      length: Count.nullable(),
      mate: CarAt.nullable(),
    }),
  ),
});

export const LevelBuildResult = z.discriminatedUnion("status", [
  z.strictObject({
    index: Index,
    status: z.literal("BUILT"),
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
    /** 快测（g = 0..n−1）与加测（随后 extra 局，到达时才有）。 */
    quick: WinCountWire,
    extra: WinCountWire.nullable(),
    /** 可靠损失（加测过用加测，否则快测）与方向。 */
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
    /** 全部撤回的步（`trace` 只含被接受的步）。 */
    retracted: z.array(RetractedWire),
    /** 各起点按起点顺序：结局与底稿快测读数（没跑快测为 null）。 */
    start_details: z.array(
      z.strictObject({
        end: z.enum([
          "REACHED",
          "HARD",
          "PATIENCE",
          "EVALUATIONS",
          "NO_MOVE",
          "BASE_VIOLATION",
          "UNBUILT",
          "MECHANISM_SHORT",
        ]),
        wins: Count.nullable(),
        games: z.int().min(1).nullable(),
      }),
    ),
    mechanisms: MechanismDetailWire.nullable(),
    /** 求解节点合计：求解器复核与车位余量判定。 */
    solver_nodes: Count,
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
  model: ComponentRef.meta({ title: "难度模型", description: "精测局数与玩家由子 Job 按名从登记表取" }),
  dock_limit: z.int().min(1).max(DOCKS).optional().meta({ title: "规格允许的最多车位数" }),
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
  dock_proof: z
    .strictObject({
      docks: z.int().min(1).max(DOCKS),
      status: z.enum(["FEASIBLE", "INFEASIBLE", "BUDGET_EXHAUSTED"]),
      nodes: Count,
      replayed: z.boolean().optional(),
    })
    .optional(),
});
