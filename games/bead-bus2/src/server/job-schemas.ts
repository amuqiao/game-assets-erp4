// Job 参数与结果的 zod 合同（B2-0004、B2-0005、B2-0010）。根 Job 的参数给人填（都有中文标题）。关卡数据的结构与
// `bead-bus2-level@2` 同形（B2-0003 §1）；这里只管 Job 边界的形状，合法性与见证重放由关卡读取器负责；规格的形状在
// `spec.ts`。出关子 Job（`level_build` / `level_measure`）的参数带齐网格、车队与规格，不读来源件（B2-0010 §3）。
import { choice, evidenceRef, itemRef, z } from "@erp4/sdk";
import {
  type Component,
  DOCKS,
  LAYOUTS,
  LEVEL_LIMITS,
  type Registry,
  SEARCH_STRATEGIES,
  SEAT_MAX,
} from "../shared/index.ts";
import { PROMPT_STRATEGY_TITLES, type PromptStrategyName } from "./art/prompt/types.ts";
import { ART_SIZES, artSizeTitle } from "./art/sizes.ts";
import { UNREACHABLE_POLICIES } from "./make/unreachable.ts";
import { SpecArg, SpecParams } from "./spec.ts";
import { MOODS, SEASONS, THEME_KINDS, TIMES_OF_DAY } from "./vocab.ts";
import { VOCAB } from "./vocab-data.ts";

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

/** 关卡里的车：颜色、座位与可选的机制字段（B2-0003 §2；取值的合法性以关卡读取器为准）。 */
export const LevelCar = Car.extend({
  freeze: z.int().min(1).exactOptional(),
  pair: ColorKey.exactOptional(),
  mystery: z.literal(true).exactOptional(),
  tunnel: z.int().min(1).exactOptional(),
});

/** 各列车队（带机制字段；合法性以关卡读取器为准）。 */
export const Columns = z.array(z.array(LevelCar).min(1)).min(LEVEL_LIMITS.columns.min).max(LEVEL_LIMITS.columns.max);

// ---- 主题（B2-0004） ----------------------------------------------------------------------------------------------

export const THEME_TITLE_MAX = 20;
/**
 * 英文描述的长度上限：只防写成一大段，不卡正常写法（真实模型写场景多在 70–95 个字符，2026-12-04 实测）。取 180：
 * 英文描述加上可读性标签的前缀（`pixel art of `，13 个字符）不超过平台 `images.match` 的 200 字符。
 */
export const THEME_TEXT_MAX = 180;

/** 卡面小故事的长度上限（字）：只防写成一大段。 */
export const THEME_STORY_MAX = 100;

/** 角色与搭配原文的长度上限。 */
export const THEME_WORD_MAX = 60;

const themeTitle = z
  .string()
  .min(1)
  .max(THEME_TITLE_MAX)
  .meta({ title: "主题", description: "卡的中文名，如「消防员狐狸」；不带序号" });
const storyZh = z
  .string()
  .min(1)
  .max(THEME_STORY_MAX)
  .meta({ title: "小故事", description: "卡面小故事，一两句，给玩家看" });
const subjectEn = z
  .string()
  .min(1)
  .max(THEME_TEXT_MAX)
  .regex(/^[\x20-\x7e]+$/)
  .meta({
    title: "英文描述",
    description:
      "进生图提示词，也是可读性评审的标准答案：角色长什么样、搭配怎么入画；只画一个主角；不写时间、季节与氛围（出图时另选）",
  });
const themeKind = choice(THEME_KINDS).meta({
  title: "类型",
  description: "道具：角色带着或用着一件东西；场景：角色在一个地方。扩写据此补环境；不限定尺寸",
});
const themeWord = z
  .string()
  .min(1)
  .max(THEME_WORD_MAX)
  .regex(/^[\x20-\x7e]+$/);

/** 手填登记的参数，也是主题原件的核心字段（B2-0005 §1.1）：角色池、角色与搭配可空。 */
export const ThemeRecordParams = z.strictObject({
  title: themeTitle,
  story_zh: storyZh,
  subject_en: subjectEn,
  kind: themeKind,
  character_pool: z
    .string()
    .regex(/^[a-z][a-z0-9_]*$/)
    .optional()
    .meta({ title: "角色池", description: "角色池 id，如 fantasy；可空" }),
  character: themeWord.optional().meta({ title: "角色", description: "英文原名，如 fox；可空" }),
  pairing: themeWord.optional().meta({ title: "搭配", description: "英文原文，如 firetruck；可空" }),
});

/** 数据文件的版本（四个文件内容的短哈希，B2-0005 §1.2）。 */
export const VocabVersion = z.string().regex(/^[0-9a-f]{12}$/);

/** 主题原件（B2-0005 §1）：登记的字段，生成的另记写文案的文本模型与数据版本。 */
export const ThemeContent = ThemeRecordParams.extend({
  text_model: z.string().min(1).max(100).optional(),
  vocab_version: VocabVersion.optional(),
});

/** 一次生成的主题条数。 */
export const THEMES_COUNT = { min: 1, max: 10, default: 5 } as const;

const poolChoice = (pools: readonly { id: string; name: string }[], title: string) =>
  z
    .array(choice(Object.fromEntries(pools.map((p) => [p.id, p.name]))))
    .min(1)
    .refine((list) => new Set(list).size === list.length, { message: `${title}不能重复` })
    .optional()
    .meta({ title, description: `可多选；不选在全部${title}里均匀抽` });

/** 生成主题（B2-0005 §1.3）：种子抽「角色池 → 角色 → 搭配池 → 搭配」，文本模型写名称、小故事与英文描述。 */
export const ThemesGenerateParams = z.strictObject({
  character_pools: poolChoice(VOCAB.characterPools, "角色池"),
  pairing_pools: poolChoice(VOCAB.pairingPools, "搭配池"),
  count: z
    .int()
    .min(THEMES_COUNT.min)
    .max(THEMES_COUNT.max)
    .default(THEMES_COUNT.default)
    .meta({ title: "张数", description: "生成几张卡（1–10），同一批的角色、搭配都不重复" }),
  seed: Seed32.optional().meta({
    title: "种子",
    description: "决定每张抽到的角色与搭配；同参数同种子抽到同样的卡；不填取任务自带的种子",
  }),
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

/** 提示词策略（B2-0005 §3.3，RS-15 §6 对比后保留两个）：默认美术指导两步。 */
const PROMPT_STRATEGY_CHOICES = {
  llm_art_director: `${PROMPT_STRATEGY_TITLES.llm_art_director}（默认）`,
  llm_layered_contrast: PROMPT_STRATEGY_TITLES.llm_layered_contrast,
} as const satisfies Readonly<Record<PromptStrategyName, string>>;
export const DEFAULT_PROMPT_STRATEGY: PromptStrategyName = "llm_art_director";

export const ArtGenerateParams = z.strictObject({
  theme: themeParam,
  size: sizeParam,
  time_of_day: choice(TIMES_OF_DAY).optional().meta({ title: "时间", description: "不选由扩写按主题定" }),
  season: choice(SEASONS).optional().meta({ title: "季节天气", description: "不选由扩写按主题定" }),
  mood: choice(MOODS).optional().meta({ title: "氛围", description: "不选由扩写按主题定" }),
  candidates: z.int().min(ART_CANDIDATES.min).max(ART_CANDIDATES.max).default(ART_CANDIDATES.default).meta({
    title: "生图张数",
    description: "买几张候选图（1–4，默认 1）：多张时留下颜色数多、保真分高的一张；1 张时不挑，准入不过即失败",
  }),
  prompt_strategy: choice(PROMPT_STRATEGY_CHOICES).default(DEFAULT_PROMPT_STRATEGY).meta({
    title: "提示词策略",
    description:
      "美术指导两步：文本模型先写层次、图案与点缀的构思，再扩写成分层场景计划；一步扩写：不构思，直接扩写成计划。都由代码拼最终提示词",
    "x-parameter-role": "TUNING",
  }),
  readability: z.boolean().default(true).meta({
    title: "评审可读性",
    description:
      "用本机图文匹配模型评审每张准入候选在该格数下认不认得出，读数进报告与属性、供调优汇总；不参与准入与挑选，免费。本机没有模型时记为未测（运行 ./run.sh models 下载）",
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
  description:
    "选择预设（轻松、常规、难、四种机制教学）或自定义规格；预设在 17×18 均按入门要求生产，难度模型的精测胜率决定是否命中",
});
const mechanismsParam = choice({ none: "无机制", light: "轻机制", medium: "中机制", heavy: "重机制" })
  .default("none")
  .meta({
    title: "机制密度",
    description:
      "在难度规格上叠加机制：轻、中、重三种机制密度按本关车数换算名额，由种子分给四种机制；规格本身已带机制（含教学规格）时不能再选；17×18 的入门要求不放机制",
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
/** 组件槽（B2-0010 §4）：写出即 `name` 必填，可选名与中文名来自登记表；首版各组件无参数。 */
const slot = (components: Registry<Component>, title: string, description: string) =>
  z
    .strictObject({
      name: choice(Object.fromEntries(components.entries.map((c) => [c.key, c.title]))).meta({ title }),
    })
    .meta({ title, description });

/** 出关配置（B2-0010 §4）：组件槽与参数组，省略即默认；多写、写错字段或未登记的名在受理时拒收。 */
export const MakeConfigParams = z.strictObject({
  layout: slot(LAYOUTS, "排布", "构造最易基础关的排布策略；默认剥层轮流分列").optional(),
  search: slot(SEARCH_STRATEGIES, "加难选择", "加难时从打过分的操作里挑哪一个；默认最高分优先").optional(),
  unreachable: slot(UNREACHABLE_POLICIES, "不可达策略", "全部候选都没命中时怎么办；默认产出最近候选").optional(),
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
      title: "种子",
      description: "不填取任务自带的种子；实际用的种子写进属性与报告，凭它与参数可复现",
    }),
    candidates: candidatesParam,
    count: countParam,
    config: MakeConfigParams.optional().meta({
      title: "出关配置",
      description: "怎么做：排布、加难选择、不可达策略、停止规则与快测局数；留空全部取默认",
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
            mechanisms: mechanismsParam,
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
      layout: ComponentRef,
      search: ComponentRef,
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
