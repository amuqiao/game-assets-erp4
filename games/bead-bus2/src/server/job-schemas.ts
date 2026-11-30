// Job 参数与结果的 zod 合同（B2-0004、B2-0005、B2-0006）。根 Job 的参数给人填（都有中文标题）；子 Job 的参数带齐
// 所需数据（网格、车队、种子），不读来源件，参数哈希稳定（ADR-0015 §4）。关卡数据的结构与 `bead-bus2-level@1` 同形
// （B2-0003 §1）；这里只管 Job 边界的形状，合法性与见证重放由关卡读取器负责（2A）。
import { choice, evidenceRef, itemRef, z } from "@erp4/sdk";
import { CURVE_ROWS, DOCKS, LEVEL_LIMITS, rowTitle, SEAT_MAX, STATE_LIMIT } from "../shared/index.ts";
import { ART_SIZES, artSizeTitle } from "./art/sizes.ts";

const UINT32_MAX = 2 ** 32 - 1;
const UINT64_MAX = (1n << 64n) - 1n;

/** 每关最多评估的种子数（B2-0006 §4）。 */
export const SEED_BUDGET = { min: 8, max: 64, default: 32, step: 8 } as const;
/** 每关产出数（B2-0006 §1）。 */
export const LEVEL_COUNT = { min: 1, max: 3, default: 1 } as const;
/** 批量出关每批最多条数（B2-0006 §4）。 */
export const BATCH_ENTRIES_MAX = 8;
/** 每个 search 子 Job 的种子数（B2-0006 §2）。 */
export const SEEDS_PER_SEARCH = 2;
/** 每种子最多评估次数（B2-0006 §4）。 */
export const EVALUATIONS_MAX = 300;

/** 曲线行，选项带中文说明（B2-0005 §1）。 */
export const RowKey = choice(Object.fromEntries(CURVE_ROWS.map((row) => [row.key, rowTitle(row)])));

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

const Columns = z.array(z.array(Car).min(1)).min(LEVEL_LIMITS.columns.min).max(LEVEL_LIMITS.columns.max);
const WaitCapacity = z.int().min(LEVEL_LIMITS.waitCapacity.min).max(LEVEL_LIMITS.waitCapacity.max);
const Witness = z.array(
  z
    .int()
    .min(0)
    .max(LEVEL_LIMITS.columns.max - 1),
);

/** 关卡除画作外的部分（search 结果里画作由根持有，不重复）。 */
export const LevelPlay = z.strictObject({
  columns: Columns,
  level_seed: Uint64,
  wait_capacity: WaitCapacity,
  witness: Witness,
});

/** 完整关卡（与原件同形，不含 `format`）。 */
export const LevelBody = LevelPlay.extend({ artwork: ArtworkGrid });

/** 求解与读数的三态（B2-0007）。 */
export const SolveStatus = z.enum(["SOLVED", "UNSOLVABLE", "BUDGET_EXHAUSTED"]);

/** 三个判档指标（B2-0008 §2）。 */
export const Readings = z.strictObject({
  p_rand: z.number().min(0).max(1),
  p_greedy: z.number().min(0).max(1),
  critical: z.int().min(0),
});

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

export const ArtGenerateParams = z.strictObject({ theme: themeParam, size: sizeParam });

export const ArtSelectParams = z.strictObject({
  theme: themeParam,
  evidence: z.array(evidenceRef()).min(1).max(2).meta({ title: "候选图证据", description: "已买的 1–2 张候选图" }),
  size: sizeParam,
});

// ---- 出关（B2-0006） ----------------------------------------------------------------------------------------------

const artworkParam = itemRef("artwork").meta({ title: "画作" });
const positionParam = z.int().min(1).max(99).meta({ title: "关序", description: "册里的第几关，决定曲线行" });
const seedBudgetParam = z
  .int()
  .min(SEED_BUDGET.min)
  .max(SEED_BUDGET.max)
  .multipleOf(SEED_BUDGET.step)
  .default(SEED_BUDGET.default)
  .meta({ title: "种子数", description: "最多评估多少个种子（8 的倍数）" });
const countParam = z
  .int()
  .min(LEVEL_COUNT.min)
  .max(LEVEL_COUNT.max)
  .default(LEVEL_COUNT.default)
  .meta({ title: "产出数", description: "产出几件关卡" });

export const LevelMakeParams = z.strictObject({
  artwork: artworkParam,
  position: positionParam,
  seed: Seed32.optional().meta({
    title: "种子",
    description: "不填取任务自带的种子；实际用的种子写进属性，凭它可复现",
  }),
  seed_budget: seedBudgetParam,
  count: countParam,
});

export const LevelsMakeParams = z.strictObject({
  entries: z
    .array(
      z.strictObject({
        artwork: artworkParam,
        position: positionParam,
        seed: Seed32.optional().meta({ title: "种子", description: "不填由批量种子推出" }),
      }),
    )
    .min(1)
    .max(BATCH_ENTRIES_MAX)
    .meta({ title: "各关", description: `每批最多 ${BATCH_ENTRIES_MAX} 条` }),
  seed: Seed32.meta({ title: "批量种子", description: "没写种子的条目按它推出显式种子，重新提交得到同样的关卡" }),
  seed_budget: seedBudgetParam,
  count: countParam,
});

/** 一个 search 子 Job：一个网格、一行、全部可行车队、2 个种子（B2-0006 §2 ②）。 */
export const LevelSearchParams = z.strictObject({
  row_key: RowKey.meta({ title: "曲线行" }),
  artwork: ArtworkGrid.meta({ title: "画作网格" }),
  fleets: z.array(z.array(Car).min(1)).min(1).meta({
    title: "可行车队",
    description: "每个可行车数一支或几支车队（份额车队与遮挡变体），车数即车队长度（准入派生的结果）",
  }),
  seeds: z
    .array(
      z.strictObject({
        index: z
          .int()
          .min(0)
          .max(SEED_BUDGET.max - 1),
        seed: Uint64,
      }),
    )
    .min(1)
    .max(SEEDS_PER_SEARCH)
    .meta({ title: "种子", description: "种子流的全局序号与 64 位种子，按序号串行" }),
});

/** 一个种子的候选：可解时带关卡与便宜档读数（B2-0006 §2 ②、§5）。 */
export const SearchCandidate = z.strictObject({
  index: z
    .int()
    .min(0)
    .max(SEED_BUDGET.max - 1),
  seed: Uint64,
  status: SolveStatus,
  level: LevelPlay.nullable(),
  readings: Readings.nullable(),
  /** 离档位区间的归一距离，0 为便宜档命中。 */
  distance: z.number().min(0).nullable(),
  evaluations: z.int().min(0).max(EVALUATIONS_MAX),
  budget_exhausted: z.int().min(0).max(EVALUATIONS_MAX),
});

export const LevelSearchResult = z.strictObject({
  candidates: z.array(SearchCandidate).min(1).max(SEEDS_PER_SEARCH),
});

/** 一个 measure 子 Job：一个候选的精测（B2-0006 §2 ②）。 */
export const LevelMeasureParams = z.strictObject({
  index: z
    .int()
    .min(0)
    .max(SEED_BUDGET.max - 1)
    .meta({ title: "候选序号" }),
  seed: Uint64.meta({ title: "候选种子", description: "蒙特卡洛随机流由它派生" }),
  level: LevelBody.meta({ title: "关卡" }),
});

export const LevelMeasureResult = z.strictObject({
  index: z
    .int()
    .min(0)
    .max(SEED_BUDGET.max - 1),
  /** 预算用完时为 null（不给部分读数，B2-0007）。 */
  readings: Readings.nullable(),
  /** 读数是否来自全枚举。 */
  exact: z.boolean(),
  /** 全枚举的可达状态数；未枚举时为 null。 */
  states: z.int().min(1).max(STATE_LIMIT).nullable(),
  /** 不加等待上限还能赢的最少车位；任一 D 预算用完时为 null。 */
  min_docks: z.int().min(1).max(DOCKS).nullable(),
  budget_exhausted: z.boolean(),
});
