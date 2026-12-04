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
  MOODS,
  PROMPT_STRATEGY_NAMES,
  PROMPT_STRATEGY_TITLES,
  READABLE_VALUES,
  runArtGenerate,
  runLevelMake,
  runThemesGenerate,
  SEASONS,
  THEME_KINDS,
  THEME_PRESETS,
  THEME_STORY_MAX,
  THEME_TEXT_MAX,
  THEME_TITLE_MAX,
  THEME_WORD_MAX,
  THEMES_COUNT,
  ThemeRecordParams,
  ThemesGenerateParams,
  TIMES_OF_DAY,
  themeItem,
  validateArtworkContent,
  validateLevelContent,
  validateThemeContent,
} from "./src/server/index.ts";
import {
  DIFFICULTY_MODELS,
  DOCKS,
  high32,
  LAYOUTS,
  LEVEL_LIMITS,
  MECHANISM_KINDS,
  PALETTE,
  PALETTE_SIZE,
  SEAT_MAX,
  SIZE_PRESETS,
  SPEC_KEY_VALUES,
  splitMix64,
} from "./src/shared/index.ts";

export const BEAD_BUS2_ERRORS = defineErrors([
  {
    code: "BEAD_BUS2_THEME_WORDS_EXHAUSTED",
    status: null,
    title: "可抽的角色或搭配不够",
    hint: "所选角色池或搭配池的可用词少于张数（同一批不重复）；少要几张或多选几个池",
    retryable: false,
  },
  {
    code: "BEAD_BUS2_THEME_WRITE_FAILED",
    status: null,
    title: "写主题失败",
    hint: "看详情里文本子任务的失败码（被拒、不可用或超时）；可以重试",
    retryable: true,
  },
  {
    code: "BEAD_BUS2_THEME_INVALID",
    status: null,
    title: "写的主题没有一条合格",
    hint: "看详情：整批格式不对，或逐条原因（长度、英文描述有非英文字符、同批重名）；重新提交即重新抽卡与写主题",
    retryable: false,
  },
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
    hint: "看详情逐条原因（颜色计划、层、点缀色、禁词、物体名）；没有买图；重新提交即重新扩写，或换另一个提示词策略",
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
    hint: "看失败详情逐条改规格（目标只有 L2 胜率区间，两位小数、宽度不小于两倍容差）；P1 不支持机制数量非 0 的规格，不可达策略只有 nearest",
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
    title: "候选缺少可用于出关的读数",
    hint: "看失败详情中缺少的基础关或正式精测读数；可换排布策略、换画作或调大单车上限；同参数重试结果相同",
    retryable: false,
  },
  {
    code: "BEAD_BUS2_CONSTRAINT_UNMET",
    status: null,
    title: "全部候选都违反硬约束",
    hint: "看失败详情是哪条约束（盲发上限、车位余量）；放宽规格的结构约束或换画作",
    retryable: false,
  },
] as const);

// ---- 产品 --------------------------------------------------------------------------------------------------------

type Extra = { key?: true; unit?: string; description?: string };
const integer = (name: string, title: string, min: number, max: number, extra: Extra = {}) =>
  ({ name, title, type: "INTEGER", constraints: { min, max }, required: true, source: "MEASURED", ...extra }) as const;

/** 枚举属性的值与中文名，取自参数的同一份表。 */
const enumValues = (titles: Readonly<Record<string, string>>) =>
  Object.entries(titles).map(([value, title]) => ({ value, title }));

/** 画面设定（出图参数，B2-0005 §3.3）：选了才写。 */
const settingAttribute = (name: string, title: string, titles: Readonly<Record<string, string>>) =>
  ({
    name,
    title,
    type: "ENUM",
    enum_values: enumValues(titles),
    required: false,
    source: "GIVEN",
    description: "出图时选的画面设定；没选（由扩写自定）、重选或导入的画作为空",
  }) as const;

/** 记录的模型名（供应商的模型 id 原文）：可空，后续新增模型不改声明。 */
const vocabVersion = (description: string) =>
  ({
    name: "vocab_version",
    title: "数据版本",
    type: "STRING",
    constraints: { min_length: 12, max_length: 12 },
    required: false,
    source: "GIVEN",
    description,
  }) as const;

const model = (name: string, title: string, description: string) =>
  ({
    name,
    title,
    type: "STRING",
    constraints: { min_length: 1, max_length: 100 },
    required: false,
    source: "GIVEN",
    description,
  }) as const;

const word = (name: string, title: string, description: string) =>
  ({
    name,
    title,
    type: "STRING",
    constraints: { min_length: 1, max_length: THEME_WORD_MAX },
    required: false,
    source: "GIVEN",
    description,
  }) as const;

/** 主题（B2-0005 §1）：一张角色卡，手填或生成；只管画什么，不管怎么画这一张、也不管难度。 */
export const theme = defineProduct({
  id: "theme",
  title: "主题",
  description: "一张角色卡：名称、小故事、英文描述与类型；生成的另记抽到的角色池、角色、搭配与写文案的模型",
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
      name: "story_zh",
      title: "小故事",
      type: "STRING",
      constraints: { min_length: 1, max_length: THEME_STORY_MAX },
      required: true,
      source: "GIVEN",
      key: true,
    },
    {
      name: "subject_en",
      title: "英文描述",
      type: "STRING",
      constraints: { min_length: 1, max_length: THEME_TEXT_MAX },
      required: true,
      source: "GIVEN",
      description: "进生图提示词，也是可读性评审的标准答案",
    },
    {
      name: "kind",
      title: "类型",
      type: "ENUM",
      enum_values: enumValues(THEME_KINDS),
      required: true,
      source: "GIVEN",
      key: true,
      description: "道具：角色带着或用着一件东西；场景：角色在一个地方。扩写据此补环境；不限定尺寸",
    },
    {
      name: "character_pool",
      title: "角色池",
      type: "STRING",
      constraints: { min_length: 1, max_length: THEME_WORD_MAX },
      required: false,
      source: "GIVEN",
      description: "抽到角色的池 id（数据文件 characters.json）；手填可空",
    },
    word("character", "角色", "抽到的角色（英文原名）；手填可空"),
    word("pairing", "搭配", "抽到的搭配（英文原文）；手填可空"),
    model("text_model", "写主题的模型", "生成时写名称、小故事与英文描述的文本模型；手填登记的为空"),
    vocabVersion("生成时用的数据文件版本（角色池、搭配池、规则与提示词模板）；手填登记的为空"),
  ],
  title_attribute: "title",
  summary_attributes: ["character_pool", "character", "pairing", "story_zh"],
  media: { content: ["application/json"], report: [REPORT_MEDIA_TYPE] },
  validate_content: validateThemeContent,
  appearance: { icon: "FILE_TEXT", color: "CYAN" },
});

const ART_SIZE_VALUES = ART_SIZES.map((size) => ({ value: size.key, title: size.title }));
const ART_CELLS_MAX = Math.max(...ART_SIZES.map((size) => size.width * size.height));

/** 画作（B2-0005）：调色板像素画，一像素一珠，透明为空格；按预设尺寸规整，只存一份原件（出关时再合并到 N）。 */
export const artwork = defineProduct({
  id: "artwork",
  title: "画作",
  description: "调色板像素画：一像素一颗珠子，透明为空格；按预设尺寸规整，颜色数不超过该尺寸的上限",
  attributes: [
    // 身份：名称、尺寸与怎么来的（B2-0005 §3.8）。凭证据重选与导入的画作没有提示词与扩写模型；导入的没有生图模型。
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
      description: "主题名；尺寸是属性，不进名称",
    },
    {
      name: "size",
      title: "尺寸",
      type: "ENUM",
      enum_values: ART_SIZE_VALUES,
      required: true,
      source: "GIVEN",
      key: true,
    },
    {
      name: "prompt_strategy",
      title: "提示词策略",
      type: "ENUM",
      enum_values: [
        ...PROMPT_STRATEGY_NAMES.map((value) => ({ value, title: PROMPT_STRATEGY_TITLES[value] })),
        { value: "none", title: "无（重选或导入）" },
      ],
      required: true,
      source: "GIVEN",
      key: true,
    },
    {
      name: "prompt_version",
      title: "提示词版本",
      type: "INTEGER",
      constraints: { min: 1, max: 1_000 },
      required: false,
      source: "GIVEN",
    },
    vocabVersion("出图时用的禁令版本（词表与禁令两个数据文件的短哈希）；重选、导入的为空"),
    settingAttribute("time_of_day", "时间", TIMES_OF_DAY),
    settingAttribute("season", "季节天气", SEASONS),
    settingAttribute("mood", "氛围", MOODS),
    model("text_model", "扩写模型", "扩写场景计划的文本模型（最后一轮扩写实际用的）"),
    model("image_model", "生图模型", "生成选中候选图的模型"),
    // 画面：颜色、保真与层叠（RS-15，只读数，不拦截）。
    integer("colors", "颜色数", 1, PALETTE_SIZE, { key: true }),
    {
      name: "fidelity",
      title: "保真分",
      type: "DECIMAL",
      unit: "%",
      constraints: { min: 0, max: 1 },
      required: true,
      source: "MEASURED",
      key: true,
      description: "规整后的像素一致率（像素口径）；出关合并的保真分是逐格口径，不是同一个数",
    },
    {
      name: "edge_density",
      title: "边界密度",
      type: "DECIMAL",
      unit: "%",
      constraints: { min: 0, max: 1 },
      required: true,
      source: "MEASURED",
      key: true,
      description: "相邻两珠颜色不同的比例；越高越层叠、点缀越多，过高则碎",
    },
    {
      name: "mean_region",
      title: "平均色块",
      type: "DECIMAL",
      unit: "珠",
      constraints: { min: 1, max: ART_CELLS_MAX },
      required: true,
      source: "MEASURED",
      description: "珠子数 ÷ 同色连通块数；越小越碎，越大越是大片平涂",
    },
    {
      name: "readable",
      title: "可读性",
      type: "ENUM",
      enum_values: [...READABLE_VALUES],
      required: false,
      source: "MEASURED",
      key: true,
      description:
        "评审读数（默认评审，没测成或重选画作时为空）：本机图文匹配模型在通用干扰题材里把真题材排第 1 为认得出，否则存疑；只记录，不参与准入与挑选",
    },
    integer("beads", "珠子数", 1, ART_CELLS_MAX),
    integer("accent_colors", "点缀色数", 0, PALETTE_SIZE),
    integer("min_color_beads", "最少的颜色珠子数", 1, ART_CELLS_MAX),
    // 画作特征（B2-0006 §5）：按原件与该预设的默认 Smax 算（S4）。
    integer("layers", "剥层层数", 1, ART_CELLS_MAX),
    integer("occluded_colors", "被遮挡颜色数", 0, PALETTE_SIZE),
    integer("occluded_cars", "被遮挡车数", 0, ART_CELLS_MAX),
    {
      name: "max_occlusion",
      title: "最大遮挡度",
      type: "DECIMAL",
      unit: "%",
      constraints: { min: 0, max: 1 },
      required: true,
      source: "MEASURED",
      description: "某色够不到出口的珠子占比的最大值（0 = 每色都能自己剥完）",
    },
    integer("dependency_cycles", "依赖环数", 0, ART_CELLS_MAX),
    integer("ceiling_dock", "车位压力估计", 1, DOCKS),
  ],
  title_attribute: "title",
  summary_attributes: [
    "size",
    "prompt_strategy",
    "text_model",
    "image_model",
    "colors",
    "fidelity",
    "edge_density",
    "mean_region",
    "readable",
  ],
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
/** 只记录的读数（R4、R38：不进规格、不定档）。 */
const RECORD_ONLY = "只记录（不进规格、不定档）";
const LAYOUT_VALUES = LAYOUTS.entries.map((layout) => ({ value: layout.key, title: layout.title }));
const SIZE_VALUES = [
  ...SIZE_PRESETS.map((p) => ({ value: p.key, title: `${p.width}×${p.height}` })),
  { value: "custom", title: "其他尺寸" },
];
const MECH_LEVEL_VALUES = [
  { value: "none", title: "无机制" },
  { value: "light", title: "轻机制" },
  { value: "medium", title: "中机制" },
  { value: "heavy", title: "重机制" },
  { value: "custom", title: "自定义密度" },
  { value: "teach", title: "教学" },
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
      name: "mech_level",
      title: "机制密度",
      type: "ENUM",
      enum_values: MECH_LEVEL_VALUES,
      required: true,
      source: "GIVEN",
      key: true,
      description: "本关生效的机制密度：叠加的轻 / 重、内联规格自带密度（自定义）、教学规格，或没有机制",
    },
    {
      name: "spec_key",
      title: "规格",
      type: "ENUM",
      enum_values: SPEC_KEY_VALUES,
      required: true,
      source: "GIVEN",
      description: "生产时用的规格预设；内联规格为「自定义」",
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
      title: "尺寸",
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
    integer("cars", "车数", 1, LEVEL_CELLS_MAX, { key: true, description: RECORD_ONLY }),
    integer("steps", "步数", 1, LEVEL_CELLS_MAX, { description: "车数 − 双车对数（见证长度）" }),
    integer("columns", "列数", LEVEL_LIMITS.columns.min, LEVEL_LIMITS.columns.max),
    integer("seat_cap", "单车上限", 1, SEAT_MAX),
    // 机制 ★
    ...MECHANISM_KINDS.map((kind) => integer(`mech_${kind}`, `${MECHANISM_TITLES[kind]}数`, 0, LEVEL_CELLS_MAX)),
    integer("mech_kinds", "机制种类数", 0, MECHANISM_KINDS.length),
    integer("mech_total", "机制总数", 0, LEVEL_CELLS_MAX),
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
    // 难度（精测；B2-0008 §1、§7）：难度模型胜率是规格目标与定档依据，其余只记录。模拟类读数按局数跑完；求解类读数
    // 未知不写。胜率只在同一难度模型内比较。
    {
      name: "difficulty_model",
      title: "难度模型",
      type: "ENUM",
      enum_values: DIFFICULTY_MODELS.entries.map((model) => ({ value: model.key, title: model.title })),
      required: true,
      source: "GIVEN",
      description: "量 win_rate 的尺子；模型名就是尺子身份",
    },
    {
      ...integer("difficulty_model_version", "难度模型版本", 1, 1_000_000),
      source: "GIVEN",
      description: "产出时该模型的版本号（难度区间或实现修订）；改写区间后旧件不重判",
    },
    optional(
      decimal("win_rate", "胜率", 0, 1, {
        key: true,
        unit: "%",
        description:
          "难度模型玩家的精测胜率（l2：普通玩家只看前两排、前瞻 2 步，512 局），三位小数；规格目标与定档依据",
      }),
    ),
    optional(
      integer("win_games", "胜率局数", 1, 1_000_000, { description: "win_rate 的局数（SE = √(p(1−p) ÷ 局数)）" }),
    ),
    optional(
      decimal("l1_win_rate", "L1 胜率", 0, 1, {
        unit: "%",
        description: `难度模型的同族玩家（l2：前瞻 1 步）；${RECORD_ONLY}`,
      }),
    ),
    optional(
      decimal("l3_win_rate", "L3 胜率", 0, 1, { unit: "%", description: `搜索玩家，只在深测写；${RECORD_ONLY}` }),
    ),
    optional(
      decimal("info_gap", "信息代价", -1, 1, { unit: "%", description: `L3ᶠ − L3，只在深测写；${RECORD_ONLY}` }),
    ),
    optional(
      decimal("fatal_share", "致命率", 0, 1, { unit: "%", description: `决策点上致命发车的平均占比；${RECORD_ONLY}` }),
    ),
    optional(
      integer("trap_depth", "陷阱深度", 0, LEVEL_CELLS_MAX, {
        description: `致命一步之后到卡死的步数（下中位数），没有致命发车不写；${RECORD_ONLY}`,
      }),
    ),
    optional(integer("trap_depth_max", "最大陷阱深度", 0, LEVEL_CELLS_MAX, { description: RECORD_ONLY })),
    optional(
      integer("dock_pressure", "车位压力", 1, DOCKS, { description: "能赢的最少车位数；车位余量约束的依据，只记录" }),
    ),
    optional(integer("critical", "关键步数", 0, LEVEL_CELLS_MAX, { description: RECORD_ONLY })),
    optional(integer("decisions", "决策点数", 0, LEVEL_CELLS_MAX, { description: RECORD_ONLY })),
    optional(
      integer("blind_steps", "盲发步数", 0, LEVEL_CELLS_MAX, { description: "首选获胜线上的盲发；盲发上限复核" }),
    ),
    boolean("readings_exact", "求解类读数精确", {
      description: "车位压力、关键步数、致命率、陷阱深度、决策点数、盲发步数都已知（模拟类读数按局数跑完，不看）",
    }),
    // 规格
    boolean("spec_hit", "命中规格", { key: true }),
  ],
  title_attribute: "title",
  summary_attributes: ["spec_key", "mech_level", "win_rate", "spec_hit", "size", "colors", "cars"],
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

/** 登记主题（B2-0005 §1）：手填一张卡，免费。 */
export const themeRecord = defineJob({
  type: "bead_bus2.theme_record",
  title: "登记主题",
  description: "手填登记一张角色卡：名称、小故事、英文描述与类型必填，角色池、角色与搭配可空（免费，不调用 AI）",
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

/** 生成主题（B2-0005 §1.3）：种子抽角色卡，文本模型写名称、小故事与英文描述，程序逐条校验。 */
export const themesGenerate = defineJob({
  type: "bead_bus2.themes_generate",
  title: "生成主题",
  description:
    "按种子抽角色卡「角色池 → 角色 → 搭配池 → 搭配」（可指定池，同一批角色、搭配都不重复），文本模型为每张写名称、小故事与英文描述，程序逐条校验长度与同批重名，不合格的丢掉",
  kind: "PRODUCTION",
  execution: "ORCHESTRATED",
  product: "theme",
  max_items: THEMES_COUNT.max,
  child_types: ["texts.generate"],
  paid: true,
  errors: ["BEAD_BUS2_THEME_WORDS_EXHAUSTED", "BEAD_BUS2_THEME_WRITE_FAILED", "BEAD_BUS2_THEME_INVALID"],
  params: ThemesGenerateParams,
  steps: [
    { key: "draw", title: "抽角色与搭配" },
    { key: "check", title: "逐条校验，过滤不合格的" },
  ],
  // 一次文本调用（120 s 的供应商超时）。
  timeout_ms: 300_000,
  run: runThemesGenerate,
});

/**
 * 生成画作（B2-0005 §3.2，R36）：先按提示词策略准备提示词（默认大模型扩写：`texts.generate` 子 Job，不合格
 * 再修正一次），再并发买 `candidates` 张候选图（每张一个可选的生图子 Job），规整与准入，留下一张。
 */
export const artGenerate = defineJob({
  type: "bead_bus2.art_generate",
  title: "生成画作",
  description:
    "先把主题扩写成分层场景计划并拼成提示词（默认美术指导两步，也可选一步扩写；可选时间、季节天气与氛围，不选由扩写定；不合格修正一次），再按预设尺寸买候选图（默认 1 张，可设 1–4；每张一个可选的生图子任务），像素化、规整颜色数并准入，留下颜色数多、保真分高的一张；只买 1 张时不挑，准入不过即失败；默认用本机模型评审可读性，只记录、不参与准入与挑选",
  kind: "PRODUCTION",
  execution: "ORCHESTRATED",
  product: "artwork",
  inputs: ["theme"],
  max_items: 1,
  child_types: ["texts.generate", "images.generate", "images.match"],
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
    "按规格与种子出关。规格写难度模型与难度区间；出关配置可调排布、加难选择、停止规则与快测局数，精测与判档由难度模型给出。报告按出关链路记录每一步与结论",
  kind: "PRODUCTION",
  execution: "ORCHESTRATED",
  // 子 Job 主要是 `jobs.compute` 上的 CPU 叶子：限制同时开跑的编排个数，超出的在根排队阶段等（ADR-0015 §3，M7）。
  queue: "jobs.compute_orchestration",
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
    { key: "fallback", title: "兜底" },
    { key: "emit", title: "落件" },
  ],
  timeout_ms: 60 * MINUTE,
  run: runLevelMake,
});

/** 一个候选（B2-0010 §2 ②）：排布策略构造基础关 → 朝 L2 胜率目标点受控加难 O1–O4；纯计算，崩溃整段重跑结果一致。 */
export const levelBuild = defineJob({
  type: LEVEL_BUILD,
  title: "构造候选",
  description: "一个候选：按排布策略构造基础关，再朝 L2 胜率目标点受控加难，给出关卡、见证、快测 L2 胜率与加难轨迹",
  kind: "PLAIN",
  execution: "LEAF",
  visibility: "INTERNAL",
  queue: "jobs.compute",
  params: LevelBuildParams,
  result: LevelBuildResult,
  // 只防挂死：现阶段不设耗时上限，单关超 30 分钟才考虑调优（R52），超时不先于这条界线截断（B2-0010 §7）。
  timeout_ms: 30 * MINUTE,
  execute: executeLevelBuild,
});

/** 一个候选的精测（B2-0008 §4）：L1、L2 各 512 局（独立子流）、结构读数与错误成本、诊断；可选深测（L3、信息代价）。 */
export const levelMeasure = defineJob({
  type: LEVEL_MEASURE,
  title: "精测候选",
  description:
    "一个候选的精测：L2、L1 胜率各 512 局，车位压力、关键步数、致命率、陷阱深度、盲发，可见贪心与随机胜率；可选深测 L3 与信息代价",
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
      mechanisms: entry.mechanisms,
      seed: entry.seed ?? high32(derived[index] as bigint),
      candidates: params.candidates,
      count: params.count,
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
  jobs: [themeRecord, themesGenerate, artGenerate, artSelect, levelMake, levelBuild, levelMeasure, levelsMake],
  allocators: [levelCurveAllocator],
  exporters: [levelsExporter],
  players: [levelPlayer, levelPreviewPlayer, artworkPlayer],
  presets: THEME_PRESETS,
  errors: BEAD_BUS2_ERRORS,
});
