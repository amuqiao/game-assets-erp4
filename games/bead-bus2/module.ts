// 珠车 2（bead-bus2）：珠车的正式项目（B2-0001）。规则沿用设计包 D2，出关重做，关卡生成用编排 Job。本文件是游戏的
// 全部声明：主题 → 画作（真实生图买 2 挑 1）→ 关卡 → 曲线分配 → 导出，以及三个试玩器入口。设计见 `docs/`。
// v2 升级进行中（R34）：出关 Job（level_make / level_build / level_measure / levels_make）由出关编排段（C 段）按 v2
// 重新登记；共享核心（格式 `@2`、车队、规格、排布、加难、读数）已就位。
import {
  curveAllocator,
  defineErrors,
  defineExporter,
  defineGame,
  defineJob,
  definePlayer,
  defineProduct,
  itemRef,
  REPORT_MEDIA_TYPE,
  z,
} from "@erp4/sdk";
import {
  ART_SIZES,
  ArtGenerateParams,
  ArtSelectParams,
  artSizeTitle,
  executeArtSelect,
  exportLevels,
  LEVEL_GRADES,
  levelCurve,
  runArtGenerate,
  THEME_PRESETS,
  THEME_TEXT_MAX,
  THEME_TITLE_MAX,
  ThemeRecordParams,
  themeItem,
  validateArtworkContent,
  validateLevelContent,
  validateThemeContent,
} from "./src/server/index.ts";
import { DOCKS, LEVEL_LIMITS, PALETTE, PALETTE_SIZE, SEAT_MAX, STATE_LIMIT } from "./src/shared/index.ts";

export const BEAD_BUS2_ERRORS = defineErrors([
  {
    code: "BEAD_BUS2_NO_CANDIDATE",
    status: null,
    title: "两张候选图都没买到",
    hint: "看各生图子任务的失败原因；可以重试",
    retryable: true,
  },
  {
    code: "BEAD_BUS2_ARTWORK_NOT_ADMITTED",
    status: null,
    title: "画作对这一曲线行不合格",
    hint: "看失败详情差在哪条（珠子数、颜色数、能否派生、能否出豆）；换主题、换目标行或换画作",
    retryable: false,
  },
] as const);

// ---- 产品 --------------------------------------------------------------------------------------------------------

const integer = (name: string, title: string, min: number, max: number, extra: { key?: true; unit?: string } = {}) =>
  ({ name, title, type: "INTEGER", constraints: { min, max }, required: true, source: "MEASURED", ...extra }) as const;

/** 主题（B2-0004）：人填或预设，不调用 LLM；只承载画什么，不承载难度。 */
export const theme = defineProduct({
  id: "theme",
  title: "主题",
  description: "画什么：中文主题、英文主体描述与可选风格提示",
  attributes: [
    {
      name: "title",
      title: "主题",
      type: "STRING",
      constraints: { min_length: 1, max_length: THEME_TITLE_MAX },
      required: true,
      source: "GIVEN",
      key: true,
    },
    {
      name: "subject_en",
      title: "英文主体描述",
      type: "STRING",
      constraints: { min_length: 1, max_length: THEME_TEXT_MAX },
      required: true,
      source: "GIVEN",
    },
    {
      name: "style_hint",
      title: "风格提示",
      type: "STRING",
      constraints: { min_length: 1, max_length: THEME_TEXT_MAX },
      required: false,
      source: "GIVEN",
    },
  ],
  title_attribute: "title",
  media: { content: ["application/json"] },
  validate_content: validateThemeContent,
  appearance: { icon: "FILE_TEXT", color: "CYAN" },
});

const ART_SIZE_VALUES = ART_SIZES.map((size) => ({ value: size.key, title: artSizeTitle(size) }));
const ART_SIDE_MAX = Math.max(...ART_SIZES.flatMap((size) => [size.width, size.height]));
const ART_CELLS_MAX = Math.max(...ART_SIZES.map((size) => size.width * size.height));

/** 画作（B2-0005）：调色板像素画，一像素一珠，透明为空格；按预设尺寸规整，只存一份原件（出关时再合并到 N）。 */
export const artwork = defineProduct({
  id: "artwork",
  title: "画作",
  description: "调色板像素画：一像素一颗珠子，透明为空格；按预设尺寸规整，颜色数不超过该尺寸的上限",
  attributes: [
    {
      name: "source_kind",
      title: "来源",
      type: "ENUM",
      enum_values: [
        { value: "generated", title: "通用生图" },
        { value: "imported", title: "外部导入" },
      ],
      required: true,
      source: "GIVEN",
    },
    {
      name: "title",
      title: "名称",
      type: "STRING",
      constraints: { min_length: 1, max_length: THEME_TITLE_MAX },
      required: true,
      source: "GIVEN",
    },
    {
      name: "size",
      title: "预设尺寸",
      type: "ENUM",
      enum_values: ART_SIZE_VALUES,
      required: true,
      source: "GIVEN",
      key: true,
    },
    integer("width", "宽", 1, ART_SIDE_MAX, { unit: "格" }),
    integer("height", "高", 1, ART_SIDE_MAX, { unit: "格" }),
    integer("beads", "珠子数", 1, ART_CELLS_MAX, { key: true }),
    integer("colors", "颜色数", 1, PALETTE_SIZE, { key: true }),
    integer("accent_colors", "点缀色数", 0, PALETTE_SIZE),
    integer("min_color_beads", "最少一色珠子数", 1, ART_CELLS_MAX),
    {
      name: "fidelity",
      title: "保真分",
      type: "DECIMAL",
      constraints: { min: 0, max: 1 },
      required: true,
      source: "MEASURED",
    },
  ],
  title_attribute: "title",
  media: { content: ["image/png"], report: [REPORT_MEDIA_TYPE] },
  sources: [{ role: "theme", title: "主题", product: "theme", required: true }],
  validate_content: validateArtworkContent,
  appearance: { icon: "PICTURE", color: "MAGENTA" },
});

const LEVEL_SIDE_MAX = LEVEL_LIMITS.side.max;
const decimal = (name: string, title: string, min: number, max: number, extra: { key?: true; unit?: string } = {}) =>
  ({ name, title, type: "DECIMAL", constraints: { min, max }, required: true, source: "MEASURED", ...extra }) as const;

/**
 * 关卡（B2-0003、B2-0008 §4）：原件 `bead-bus2-level@2` 内嵌画作、车队、`level_seed` 与获胜见证；属性是量与读数。
 * v2 属性全表（B2-0003 §4）随出关编排段（C 段）补齐；这里只删了 v1 的等待上限。
 */
export const level = defineProduct({
  id: "level",
  title: "关卡",
  description: "一关珠车：画作的珠子、各列车队与一条获胜见证；属性记录量与难度读数",
  attributes: [
    {
      name: "title",
      title: "名称",
      type: "STRING",
      constraints: { min_length: 1, max_length: 40 },
      required: true,
      source: "GIVEN",
    },
    {
      name: "curve_key",
      title: "曲线行",
      type: "STRING",
      constraints: { min_length: 1, max_length: 40 },
      required: true,
      source: "GIVEN",
    },
    integer("width", "宽", LEVEL_LIMITS.side.min, LEVEL_SIDE_MAX, { unit: "格" }),
    integer("height", "高", LEVEL_LIMITS.side.min, LEVEL_SIDE_MAX, { unit: "格" }),
    integer("beads", "珠子数", 1, LEVEL_SIDE_MAX ** 2),
    integer("colors", "颜色数", 1, PALETTE_SIZE, { key: true }),
    integer("cars", "车数", 1, LEVEL_SIDE_MAX ** 2, { key: true }),
    integer("columns", "列数", LEVEL_LIMITS.columns.min, LEVEL_LIMITS.columns.max),
    integer("max_seats", "最大座位", 1, SEAT_MAX, { key: true }),
    decimal("mean_seats", "平均座位", 1, SEAT_MAX),
    decimal("p_rand", "随机玩家胜率", 0, 1, { key: true }),
    decimal("p_greedy", "贪心玩家胜率", 0, 1),
    integer("critical", "关键决策数", 0, LEVEL_SIDE_MAX ** 2, { key: true }),
    { ...integer("min_docks", "最少车位", 1, DOCKS), required: false },
    { name: "readings_exact", title: "读数精确", type: "BOOLEAN", required: true, source: "MEASURED" },
    { ...integer("states", "可达状态数", 1, STATE_LIMIT), required: false },
    { name: "tier_hit", title: "命中目标档", type: "BOOLEAN", required: true, source: "MEASURED" },
    { ...integer("seed", "生成种子", 0, 2 ** 32 - 1), source: "GIVEN" },
  ],
  title_attribute: "title",
  media: { content: ["application/json"], report: [REPORT_MEDIA_TYPE] },
  sources: [{ role: "artwork", title: "画作", product: "artwork", required: true }],
  // 严格读取关卡、重放见证并核对属性；调色板用全游戏的 25 色（与画作同一张表）。
  validate_content: (content, attributes) =>
    validateLevelContent(
      content,
      attributes,
      PALETTE.map((p) => p.hex),
    ),
  default_grades: LEVEL_GRADES,
  appearance: { icon: "CAR", color: "ORANGE" },
});

// ---- Job ---------------------------------------------------------------------------------------------------------

/** 登记主题（B2-0004 §2）：免费，参数即三个属性。 */
export const themeRecord = defineJob({
  type: "bead_bus2.theme_record",
  title: "登记主题",
  description: "登记一个画作主题（免费，不调用 AI）",
  kind: "PRODUCTION",
  execution: "LEAF",
  product: "theme",
  max_items: 1,
  params: ThemeRecordParams,
  timeout_ms: 60_000,
  async execute(_ctx, params) {
    return { items: [themeItem(params)] };
  },
});

/** 生成画作（B2-0005 §3）：并发买 2 张候选图（两个可选的生图子 Job），按预设尺寸规整与准入，留下一张。 */
export const artGenerate = defineJob({
  type: "bead_bus2.art_generate",
  title: "生成画作",
  description:
    "按主题与预设尺寸买 2 张候选图（两个可选的生图子任务），像素化、规整颜色数并准入，留下颜色数多、保真分高的一张",
  kind: "PRODUCTION",
  execution: "ORCHESTRATED",
  product: "artwork",
  inputs: ["theme"],
  max_items: 1,
  child_types: ["images.generate"],
  paid: true,
  errors: ["BEAD_BUS2_NO_CANDIDATE", "BEAD_BUS2_ARTWORK_NOT_ADMITTED"],
  params: ArtGenerateParams,
  steps: [{ key: "assess", title: "评估候选图" }],
  // 每个生图子 Job 要一次完整的供应商请求（180 s）加对象写入，都在这个截止之内。
  timeout_ms: 900_000,
  run: runArtGenerate,
});

/** 重选画作（B2-0005 §3）：凭已买的证据重跑管线，免费。 */
export const artSelect = defineJob({
  type: "bead_bus2.art_select",
  title: "重选画作",
  description: "凭已买的候选图证据按预设尺寸重新像素化、规整、准入并入库（免费，不再买图）",
  kind: "PRODUCTION",
  execution: "LEAF",
  product: "artwork",
  inputs: ["theme"],
  max_items: 1,
  errors: ["BEAD_BUS2_ARTWORK_NOT_ADMITTED"],
  params: ArtSelectParams,
  timeout_ms: 120_000,
  execute: executeArtSelect,
});

// ---- 出关（v2 升级中的占位） -------------------------------------------------------------------------------------

/**
 * v1 出关已按 R34 删除，v2 出关编排（`level_make` 根 + 每候选一个 `level_build` 子 Job + `level_measure`，R35）由
 * C 段重写。在那之前四个类型保留登记（类型、形态与队列同 v1，平台装配与 apps 的测试按它们核对），参数为空，执行即
 * 明确报错，不静默产出任何东西。C 段接通时整段替换。
 */
const V2_PENDING = "bead-bus2 v2 出关尚未接通（C 段重写 level_make / level_build / level_measure）";
const PendingParams = z.strictObject({});
const PendingMakeParams = z.strictObject({ artwork: itemRef("artwork").meta({ title: "画作" }) });
const pending = async (): Promise<never> => {
  throw new Error(V2_PENDING);
};

export const levelMake = defineJob({
  type: "bead_bus2.level_make",
  title: "出关",
  description: "v2 出关编排尚未接通（C 段）：提交即失败",
  kind: "PRODUCTION",
  execution: "ORCHESTRATED",
  product: "level",
  inputs: ["artwork"],
  max_items: 3,
  child_types: ["bead_bus2.level_search", "bead_bus2.level_measure"],
  params: PendingMakeParams,
  timeout_ms: 60_000,
  run: pending,
});

export const levelSearch = defineJob({
  type: "bead_bus2.level_search",
  title: "构造候选",
  description: "v2 出关尚未接通（C 段改为 level_build）：提交即失败",
  kind: "PLAIN",
  execution: "LEAF",
  visibility: "INTERNAL",
  queue: "jobs.compute",
  params: PendingParams,
  result: PendingParams,
  timeout_ms: 60_000,
  execute: pending,
});

export const levelMeasure = defineJob({
  type: "bead_bus2.level_measure",
  title: "精测关卡",
  description: "v2 出关尚未接通（C 段）：提交即失败",
  kind: "PLAIN",
  execution: "LEAF",
  visibility: "INTERNAL",
  queue: "jobs.compute",
  params: PendingParams,
  result: PendingParams,
  timeout_ms: 60_000,
  execute: pending,
});

export const levelsMake = defineJob({
  type: "bead_bus2.levels_make",
  title: "批量出关",
  description: "v2 出关尚未接通（C 段）：提交即失败",
  kind: "BATCH",
  entry_type: "bead_bus2.level_make",
  select: "ALL",
  params: z.strictObject({ entries: z.array(PendingMakeParams).min(1).max(8).meta({ title: "各关" }) }),
  plan: (params) => params.entries,
});

// ---- 分配、导出、试玩器 ------------------------------------------------------------------------------------------

export const levelCurveAllocator = curveAllocator({
  id: "level_curve",
  title: "难度曲线",
  description: "册里第 k 关取为曲线第 k 行做的关卡（达标优先、再推荐、再最新），不重复用件；缺货留空并写明是哪一行",
  curve: levelCurve,
  default: true,
});

/** 关卡交付包（B2-0010）：清单 + 每关发布文件 + 规则核对向量；校验一次列出全部问题。 */
export const levelsExporter = defineExporter({
  format: "bead-bus2.levels",
  title: "关卡交付包",
  description:
    "核对每格都是有效关卡（见证成立、属性与原件一致、符合曲线行、画作一致、不重复、节奏合规），否则列出全部问题；通过时导出清单、逐关发布文件与规则核对向量",
  curves: [levelCurve],
  export: (snapshot) => exportLevels(snapshot, levelCurve),
});

export const levelPlayer = definePlayer({
  id: "level_play",
  title: "关卡试玩",
  products: ["level"],
  uses: ["PLAY"],
  entry: "level.html",
});

export const levelPreviewPlayer = definePlayer({
  id: "level_preview",
  title: "关卡预览",
  products: ["level"],
  uses: ["PREVIEW"],
  entry: "level-preview.html",
});

export const artworkPlayer = definePlayer({
  id: "artwork_view",
  title: "画作查看",
  products: ["artwork"],
  uses: ["PREVIEW"],
  entry: "artwork.html",
});

export const beadBus2Game = defineGame({
  id: "bead-bus2",
  title: "珠车 2",
  errorPrefix: "BEAD_BUS2",
  products: [theme, artwork, level],
  jobs: [themeRecord, artGenerate, artSelect, levelMake, levelSearch, levelMeasure, levelsMake],
  allocators: [levelCurveAllocator],
  exporters: [levelsExporter],
  players: [levelPlayer, levelPreviewPlayer, artworkPlayer],
  presets: THEME_PRESETS,
  errors: BEAD_BUS2_ERRORS,
});
