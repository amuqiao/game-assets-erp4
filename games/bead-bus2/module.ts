// 珠车 2（bead-bus2）：珠车的正式项目（B2-0001）。规则沿用设计包 D2，出关按规格 + 种子生产（v2，R32–R35）。本文件
// 是游戏的全部声明：主题 → 画作（真实生图，默认买 2 挑 1，R36）→ 关卡（出关编排：每候选一个构造子 Job）→ 曲线分配
// → 导出，以及三个试玩器入口。设计见 `docs/`。
import {
  type AttributeDeclaration,
  curveAllocator,
  defineErrors,
  defineExporter,
  defineGame,
  defineJob,
  definePlayer,
  defineProduct,
  REPORT_MEDIA_TYPE,
} from "@erp4/sdk";
import {
  ART_SIZES,
  ArtGenerateParams,
  ArtSelectParams,
  artSizeTitle,
  executeArtSelect,
  executeLevelBuild,
  executeLevelMeasure,
  exportLevels,
  LEVEL_BUILD,
  LEVEL_COUNT,
  LEVEL_GRADES,
  LEVEL_MEASURE,
  LevelBuildParams,
  LevelBuildResult,
  LevelMakeParams,
  LevelMeasureParams,
  LevelMeasureResult,
  LevelsMakeParams,
  levelCurve,
  runArtGenerate,
  runLevelMake,
  THEME_PRESETS,
  THEME_TEXT_MAX,
  THEME_TITLE_MAX,
  ThemeRecordParams,
  themeItem,
  validateArtworkContent,
  validateLevelContent,
  validateThemeContent,
} from "./src/server/index.ts";
import {
  DOCKS,
  high32,
  LEVEL_LIMITS,
  MECHANISM_KINDS,
  PALETTE,
  PALETTE_SIZE,
  SEAT_MAX,
  SIZE_PRESETS,
  splitMix64,
} from "./src/shared/index.ts";

export const BEAD_BUS2_ERRORS = defineErrors([
  {
    code: "BEAD_BUS2_NO_CANDIDATE",
    status: null,
    title: "候选图都没买到",
    hint: "看各生图子任务的失败原因；可以重试",
    retryable: true,
  },
  {
    code: "BEAD_BUS2_PROMPT_EXPAND_FAILED",
    status: null,
    title: "提示词扩写失败",
    hint: "看详情里扩写子任务的失败码（被拒、不可用或超时）；没有买图，可以重试（只重新扩写）",
    retryable: true,
  },
  {
    code: "BEAD_BUS2_PROMPT_INVALID",
    status: null,
    title: "扩写两轮都不合格",
    hint: "看详情逐条原因（颜色计划、层、点缀色、禁词、物体名）；没有买图；重新提交即重新扩写，或改用固定模板策略",
    retryable: false,
  },
  {
    code: "BEAD_BUS2_ARTWORK_NOT_ADMITTED",
    status: null,
    title: "画作不合格",
    hint: "看失败详情差在哪条（尺寸、颜色数、空格、能否出珠；出关时还有规格的颜色区间）；换主题、换尺寸、换画作或换规格",
    retryable: false,
  },
  {
    code: "BEAD_BUS2_SPEC_INVALID",
    status: null,
    title: "规格不合法",
    hint: "看失败详情逐条改规格；P1 不支持机制数量非 0 的规格，不可达策略只有 nearest",
    retryable: false,
  },
  {
    code: "BEAD_BUS2_BASE_UNBUILDABLE",
    status: null,
    title: "全部候选都构造不出基础关",
    hint: "看失败详情每个候选卡在哪一步；换排布策略、换画作或调大单车上限",
    retryable: false,
  },
  {
    code: "BEAD_BUS2_READINGS_UNKNOWN",
    status: null,
    title: "全部候选的基础关读数都说不清",
    hint: "看失败详情是哪个读数、在哪个车位数或哪一步、用完多少节点预算；换排布策略、换画作或调大单车上限（车少的关好判）；同参数重试结果相同",
    retryable: false,
  },
  {
    code: "BEAD_BUS2_CONSTRAINT_UNMET",
    status: null,
    title: "全部候选都违反硬约束",
    hint: "看失败详情是哪条约束（如盲发上限）；放宽规格的结构约束或换画作",
    retryable: false,
  },
] as const);

// ---- 产品 --------------------------------------------------------------------------------------------------------

type Extra = { key?: true; unit?: string; description?: string };
const integer = (name: string, title: string, min: number, max: number, extra: Extra = {}) =>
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
  summary_attributes: ["subject_en"],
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
      description: "规整后的像素一致率（像素口径）；出关合并的保真分是逐格口径，不是同一个数",
    },
    // 画作特征（B2-0006 §5）：按原件与该预设的默认 Smax 算（S4）。
    integer("layers", "剥层层数", 1, ART_CELLS_MAX),
    integer("occluded_colors", "被遮挡颜色数", 0, PALETTE_SIZE),
    integer("occluded_cars", "被遮挡车数", 0, ART_CELLS_MAX),
    {
      name: "max_occlusion",
      title: "最大遮挡度",
      type: "DECIMAL",
      constraints: { min: 0, max: 1 },
      required: true,
      source: "MEASURED",
      description: "某色够不到出口的珠子占比的最大值（0 = 每色都能自己剥完）",
    },
    integer("dependency_cycles", "依赖环数", 0, ART_CELLS_MAX),
    integer("ceiling_dock", "车位压力估计", 1, DOCKS),
    // 提示词来源（B2-0016 §4）：凭证据重选与导入的画作为 none，版本为空。
    {
      name: "prompt_strategy",
      title: "提示词策略",
      type: "ENUM",
      enum_values: [
        { value: "llm_expand", title: "大模型扩写" },
        { value: "llm_expand_t03", title: "大模型扩写（无推理 + 温度 0.3）" },
        { value: "template", title: "固定模板" },
        { value: "none", title: "无（重选或导入）" },
      ],
      required: true,
      source: "GIVEN",
    },
    {
      name: "prompt_version",
      title: "提示词版本",
      type: "INTEGER",
      constraints: { min: 1, max: 1_000 },
      required: false,
      source: "GIVEN",
    },
  ],
  title_attribute: "title",
  summary_attributes: ["size", "colors", "beads", "fidelity", "prompt_version"],
  media: { content: ["image/png"], report: [REPORT_MEDIA_TYPE] },
  sources: [{ role: "theme", title: "主题", product: "theme", required: true }],
  validate_content: validateArtworkContent,
  appearance: { icon: "PICTURE", color: "MAGENTA" },
});

const LEVEL_SIDE_MAX = LEVEL_LIMITS.side.max;
const LEVEL_CELLS_MAX = LEVEL_SIDE_MAX ** 2;
const decimal = (name: string, title: string, min: number, max: number | undefined, extra: Extra = {}) =>
  ({
    name,
    title,
    type: "DECIMAL",
    constraints: max === undefined ? { min } : { min, max },
    required: true,
    source: "MEASURED",
    ...extra,
  }) as const;
const boolean = (name: string, title: string, extra: Extra = {}) =>
  ({ name, title, type: "BOOLEAN", required: true, source: "MEASURED", ...extra }) as const;
const optional = (attribute: AttributeDeclaration): AttributeDeclaration => ({ ...attribute, required: false });
/** 难度四维（R38）里只记录的两维的说明。 */
const INFORMATION = "难度维度：信息（只记录）";
const QUANTITY = "难度维度：量（只记录）";
const LAYOUT_VALUES = [
  { value: "peel_round_robin", title: "剥层轮流分列" },
  { value: "peel_cluster", title: "同色集中" },
  { value: "peel_seeded", title: "剥层带种子扰动" },
];
const UNREACHABLE_VALUES = [
  { value: "nearest", title: "最近" },
  { value: "reject", title: "拒绝" },
  { value: "downgrade", title: "降级" },
];
const SIZE_VALUES = [
  ...SIZE_PRESETS.map((p) => ({ value: p.key, title: `${p.width}×${p.height} 预设` })),
  { value: "custom", title: "非预设" },
];
const MECHANISM_TITLES = { freeze: "冰冻", pair: "双车", mystery: "神秘", tunnel: "隧道" } as const;

/**
 * 关卡（B2-0003 §4 属性全表）：原件 `bead-bus2-level@2` 内嵌画作、车队、`level_seed` 与获胜见证；属性分标识、量 ★、
 * 机制 ★、指标、规格、画作几组。★ 项由原件推出，`validate_content` 核对；指标来自精测，可能未知（缺值即未知，Q3-2）；
 * 规格项与目标点来自出关准入，原件无法自证。
 */
export const level = defineProduct({
  id: "level",
  title: "关卡",
  description: "一关珠车：画作的珠子、各列车队与一条获胜见证；属性记录量、机制、难度读数与生产时的规格",
  attributes: [
    // 标识
    {
      name: "title",
      title: "名称",
      type: "STRING",
      constraints: { min_length: 1, max_length: 80 },
      required: true,
      source: "GIVEN",
    },
    {
      name: "spec_key",
      title: "规格名",
      type: "STRING",
      constraints: { min_length: 1, max_length: 40 },
      required: true,
      source: "GIVEN",
    },
    {
      name: "spec_digest",
      title: "规格摘要",
      type: "STRING",
      constraints: { min_length: 16, max_length: 16 },
      required: true,
      source: "GIVEN",
      description: "规格规范 JSON 的 sha256 前 16 位",
    },
    { ...integer("seed", "生成种子", 0, 2 ** 32 - 1), source: "GIVEN" },
    {
      name: "layout",
      title: "排布策略",
      type: "ENUM",
      enum_values: LAYOUT_VALUES,
      required: true,
      source: "GIVEN",
    },
    // 量 ★
    {
      name: "size",
      title: "预设尺寸",
      type: "ENUM",
      enum_values: SIZE_VALUES,
      required: true,
      source: "MEASURED",
      key: true,
    },
    integer("width", "宽", LEVEL_LIMITS.side.min, LEVEL_SIDE_MAX, { unit: "格" }),
    integer("height", "高", LEVEL_LIMITS.side.min, LEVEL_SIDE_MAX, { unit: "格" }),
    integer("beads", "珠子数", 1, LEVEL_CELLS_MAX),
    integer("colors", "颜色数", 1, PALETTE_SIZE, { key: true }),
    integer("colors_source", "原件颜色数", 1, PALETTE_SIZE),
    integer("cars", "车数", 1, LEVEL_CELLS_MAX, { key: true, description: QUANTITY }),
    integer("columns", "列数", LEVEL_LIMITS.columns.min, LEVEL_LIMITS.columns.max),
    integer("seat_cap", "单车上限", 1, SEAT_MAX),
    integer("max_seats", "最大座位", 1, SEAT_MAX, { description: QUANTITY }),
    integer("min_seats", "最小座位", 1, SEAT_MAX, { description: QUANTITY }),
    decimal("mean_seats", "平均座位", 1, SEAT_MAX),
    // 机制 ★
    ...MECHANISM_KINDS.map((kind) => integer(`mech_${kind}`, `${MECHANISM_TITLES[kind]}数`, 0, LEVEL_CELLS_MAX)),
    integer("mech_kinds", "机制种类数", 0, MECHANISM_KINDS.length),
    integer("mech_total", "机制总数", 0, LEVEL_CELLS_MAX, { description: QUANTITY }),
    {
      name: "mechanisms",
      title: "机制",
      type: "LIST",
      item_type: "ENUM",
      enum_values: MECHANISM_KINDS.map((kind) => ({ value: kind, title: MECHANISM_TITLES[kind] })),
      constraints: { min_items: 0, max_items: MECHANISM_KINDS.length },
      required: true,
      source: "MEASURED",
    },
    boolean("teach_ok", "教学构成满足"),
    integer("base_blind", "沿见证的盲发", 0, LEVEL_CELLS_MAX),
    // 指标（精测；未知不写）。难度四维（R38）：空间 / 精度 / 信息 / 量，写在说明里供工作台按维度查看。
    optional(integer("dock_pressure", "车位压力", 1, DOCKS, { key: true, description: "难度维度：空间（规格目标）" })),
    optional(
      decimal("safe_share", "安全占比", 0, 1, {
        key: true,
        description: "难度维度：精度（只记录，不作规格目标，R37）",
      }),
    ),
    optional(
      integer("critical", "关键步数", 0, LEVEL_CELLS_MAX, { key: true, description: "难度维度：精度（规格目标）" }),
    ),
    optional(integer("decisions", "决策点数", 0, LEVEL_CELLS_MAX)),
    optional(integer("traps", "陷阱数", 0, LEVEL_CELLS_MAX, { description: INFORMATION })),
    optional(integer("blind_steps", "盲发步数", 0, LEVEL_CELLS_MAX, { description: INFORMATION })),
    optional(decimal("p_greedy", "可见贪心胜率", 0, 1, { description: INFORMATION })),
    optional(decimal("p_rand", "随机胜率", 0, 1)),
    boolean("readings_exact", "结构读数精确", {
      description: "车位压力、关键步数、安全占比、决策点数、盲发步数都已知（随机胜率另见 p_rand_exact）",
    }),
    boolean("p_rand_exact", "随机胜率精确", { description: "随机胜率来自全枚举；否则是蒙特卡洛估计" }),
    // 规格
    boolean("spec_hit", "命中规格", { key: true }),
    decimal("loss", "到规格的损失", 0, undefined),
    optional({
      name: "unreachable_policy",
      title: "不可达策略",
      type: "ENUM",
      enum_values: UNREACHABLE_VALUES,
      required: true,
      source: "GIVEN",
    }),
    boolean("spec_downgraded", "按降级规格生产"),
    optional({ ...integer("target_dock_pressure", "目标车位压力", 1, DOCKS), source: "GIVEN" }),
    optional({ ...integer("target_critical", "目标关键步数", 0, LEVEL_CELLS_MAX), source: "GIVEN" }),
    // 画作
    integer("ceiling_dock", "车位压力估计", 1, DOCKS),
  ],
  title_attribute: "title",
  summary_attributes: ["size", "colors", "cars", "dock_pressure", "critical", "p_greedy", "spec_hit", "spec_key"],
  media: { content: ["application/json"], report: [REPORT_MEDIA_TYPE] },
  sources: [{ role: "artwork", title: "画作", product: "artwork", required: true }],
  // 严格读取关卡、重放见证并核对 ★ 属性；调色板用全游戏的 25 色（与画作同一张表）。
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

/**
 * 生成画作（B2-0005 §3，B2-0016 §1，R36）：先按提示词策略准备提示词（默认大模型扩写：`texts.generate` 子 Job，不合格
 * 再修正一次），再并发买 `candidates` 张候选图（每张一个可选的生图子 Job），规整与准入，留下一张。
 */
export const artGenerate = defineJob({
  type: "bead_bus2.art_generate",
  title: "生成画作",
  description:
    "先把主题扩写成分层场景计划并拼成提示词（默认大模型扩写，不合格修正一次；可选固定模板），再按预设尺寸买候选图（默认 1 张，可设 1–4；每张一个可选的生图子任务），像素化、规整颜色数并准入，留下颜色数多、保真分高的一张；只买 1 张时不挑，准入不过即失败",
  kind: "PRODUCTION",
  execution: "ORCHESTRATED",
  product: "artwork",
  inputs: ["theme"],
  max_items: 1,
  child_types: ["texts.generate", "images.generate"],
  paid: true,
  errors: [
    "BEAD_BUS2_PROMPT_EXPAND_FAILED",
    "BEAD_BUS2_PROMPT_INVALID",
    "BEAD_BUS2_NO_CANDIDATE",
    "BEAD_BUS2_ARTWORK_NOT_ADMITTED",
  ],
  params: ArtGenerateParams,
  steps: [
    { key: "plan_input", title: "算提示词输入" },
    { key: "prompt_1", title: "校验第 1 轮扩写并拼提示词" },
    { key: "prompt_2", title: "校验第 2 轮扩写并拼提示词" },
    { key: "assess", title: "评估候选图" },
  ],
  // 最多两次扩写（各 120 s 的供应商超时）加并发生图子 Job（一次完整的供应商请求 180 s 加对象写入），都在这个截止之内。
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

// ---- 出关（B2-0010，R35） ---------------------------------------------------------------------------------------

const MINUTE = 60_000;

/**
 * 出关（B2-0010 §1–§2）：按规格 + 种子生产。准入（取 N、合并、特征、车队、目标点）→ 每个候选一个 `level_build` 子 Job
 * （按波，每波至多 8 个）→ 要精测的候选各一个 `level_measure` 子 Job → 挑选 → 落件。命中不了规格照样产出损失最小的
 * 可解关，`spec_hit = false`。
 */
export const levelMake = defineJob({
  type: "bead_bus2.level_make",
  title: "出关",
  description:
    "按规格与种子出关：由种子取颜色数 N 与各指标目标点，每个候选一个构造子任务朝目标点受控加难，精测后按到目标点的损失挑选；没命中规格照样产出最近的可解关并在报告写明差在哪条",
  kind: "PRODUCTION",
  execution: "ORCHESTRATED",
  product: "level",
  inputs: ["artwork"],
  max_items: LEVEL_COUNT.max,
  child_types: [LEVEL_BUILD, LEVEL_MEASURE],
  errors: [
    "BEAD_BUS2_SPEC_INVALID",
    "BEAD_BUS2_ARTWORK_NOT_ADMITTED",
    "BEAD_BUS2_BASE_UNBUILDABLE",
    "BEAD_BUS2_READINGS_UNKNOWN",
    "BEAD_BUS2_CONSTRAINT_UNMET",
  ],
  params: LevelMakeParams,
  steps: [
    { key: "admit", title: "准入" },
    { key: "pick", title: "挑选" },
    { key: "emit", title: "落件" },
  ],
  timeout_ms: 60 * MINUTE,
  run: runLevelMake,
});

/** 一个候选（B2-0010 §2 ②）：排布策略构造基础关 → 受控加难 O1–O4 → 快档读数；纯计算，崩溃整段重跑结果一致。 */
export const levelBuild = defineJob({
  type: LEVEL_BUILD,
  title: "构造候选",
  description: "一个候选：按排布策略构造基础关，再朝目标点受控加难，给出关卡、见证、快档读数与加难轨迹",
  kind: "PLAIN",
  execution: "LEAF",
  visibility: "INTERNAL",
  queue: "jobs.compute",
  params: LevelBuildParams,
  result: LevelBuildResult,
  timeout_ms: 30 * MINUTE,
  execute: executeLevelBuild,
});

/** 一个候选的精测（B2-0008 §4）：结构读数 + 只记录的信息读数，预算加大，全枚举可行时用精确值。 */
export const levelMeasure = defineJob({
  type: LEVEL_MEASURE,
  title: "精测候选",
  description: "一个候选的精测：车位压力、安全占比、关键步数，另测盲发、陷阱、可见贪心与随机胜率",
  kind: "PLAIN",
  execution: "LEAF",
  visibility: "INTERNAL",
  queue: "jobs.compute",
  params: LevelMeasureParams,
  result: LevelMeasureResult,
  timeout_ms: 30 * MINUTE,
  execute: executeLevelMeasure,
});

/**
 * 批量出关（B2-0010 §1）：每条一个出关，plan 写显式种子（条目自带优先，否则批量种子流第 i 个输出的高 32 位），重新
 * 提交得到同样的关卡；一批可以混合不同画作与规格。`select: ALL`：生产不朝档位优化，档位产出后由阶梯判（Q10-2）。
 */
export const levelsMake = defineJob({
  type: "bead_bus2.levels_make",
  title: "批量出关",
  description: "按清单为每张画作出关（每条一个「出关」，每批最多 8 条），种子写死在每条里，重新提交得到同样的关卡",
  kind: "BATCH",
  entry_type: "bead_bus2.level_make",
  select: "ALL",
  params: LevelsMakeParams,
  plan: (params) => {
    const derived = splitMix64(BigInt(params.seed), params.entries.length);
    return params.entries.map((entry, index) => ({
      artwork: entry.artwork,
      spec: entry.spec,
      seed: entry.seed ?? high32(derived[index] as bigint),
      candidates: params.candidates,
      count: params.count,
      ...(params.on_unreachable === undefined ? {} : { on_unreachable: params.on_unreachable }),
    }));
  },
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
  jobs: [themeRecord, artGenerate, artSelect, levelMake, levelBuild, levelMeasure, levelsMake],
  allocators: [levelCurveAllocator],
  exporters: [levelsExporter],
  players: [levelPlayer, levelPreviewPlayer, artworkPlayer],
  presets: THEME_PRESETS,
  errors: BEAD_BUS2_ERRORS,
});
