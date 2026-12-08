// 珠车 2（bead-bus2）：珠车的正式项目（B2-0001）。规则沿用设计包 D2，出关按规格 + 种子生产（v2，R32–R35）。本文件
// 是游戏的全部声明：角色与背景素材（B2-0017）、画作（抽签 + 写画面 + 真实生图，R59）→ 关卡（出关编排：每候选一个构造子 Job）→ 曲线分配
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
  ART_CELLS_MAX,
  ART_SIZES,
  ART_TITLE_MAX,
  ArtGenerateParams,
  ArtProceduralParams,
  ArtSelectParams,
  artSplitOpenai,
  BACKDROP_MODEL,
  BACKDROP_TITLE_MAX,
  BRIEF_MAX,
  backdropOpenai,
  CHAIN_INFOS,
  CHAIN_JOBS,
  executeArtProcedural,
  executeArtSelect,
  executeLevelBuild,
  executeLevelMeasure,
  exportLevels,
  FRAMING_TITLES,
  FRAMINGS,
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
  OPENAI_BACKDROP,
  OPENAI_SPRITE_ASSET,
  PAIRING_KINDS,
  PICK_CRAFTS,
  PICTURE_MODEL,
  PROCESS_CRAFTS,
  PROMPT_CRAFTS,
  READABLE_VALUES,
  runArtGenerate,
  runLevelMake,
  SCENE_MAX,
  SPRITE_MODEL,
  SPRITE_TITLE_MAX,
  STORY_MAX,
  SUBJECT_MAX,
  SYMMETRIES,
  SYMMETRY_TITLES,
  spriteOpenai,
  validateArtworkContent,
  validateBackdropContent,
  validateLevelContent,
  validateSpriteContent,
  WORD_MAX,
} from "./src/server/index.ts";
import { DIFFICULTY_RULERS } from "./src/server/registries.ts";
import { TOOLS } from "./src/server/tools/index.ts";
import {
  DOCKS,
  high32,
  LEVEL_LIMITS,
  MECHANISM_KINDS,
  PALETTE,
  PALETTE_SIZE,
  SEAT_MAX,
  SIZE_PRESETS,
  SPEC_KEY_VALUES,
  splitMix64,
} from "./src/shared/index.ts";

/** 五段可选色的段名（开局 → 残局，B2-0006 §8.9）。 */
const CHOICE_BAND_TITLES = ["开局", "前段", "中段", "后段", "残局"] as const;

export const BEAD_BUS2_ERRORS = defineErrors([
  {
    code: "BEAD_BUS2_NO_WORDS",
    status: null,
    title: "没有可抽的角色或搭配",
    hint: "所选角色池或搭配池里的词都被禁用了；多选几个池，或在 content-rules.json 里调整禁用",
    retryable: false,
  },
  {
    code: "BEAD_BUS2_WRITE_FAILED",
    status: null,
    title: "写画面失败",
    hint: "看详情里文本子任务的失败码（被拒、超时或输出不可用）；没有买图，可以重试",
    retryable: true,
  },
  {
    code: "BEAD_BUS2_WRITE_INVALID",
    status: null,
    title: "写的画面不合格",
    hint: "看详情逐条原因（挑的角色或搭配不在候选里、长度、英文描述有非英文字符）；没有买图；重新提交即重新抽签",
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
    code: "BEAD_BUS2_ARTWORK_NOT_ADMITTED",
    status: null,
    title: "画作不合格",
    hint: "看失败详情差在哪条（尺寸、颜色数、空格、能否出珠；出关时还有规格的颜色区间）；重新出图、换尺寸、换画作或换规格",
    retryable: false,
  },
  {
    code: "BEAD_BUS2_ASSET_NOT_ADMITTED",
    status: null,
    title: "素材不合格",
    hint: "看失败详情各候选越界的读数（背景：硬边、平均区域、孤立像素、保真）；重新出图会重新抽场景",
    retryable: false,
  },
  {
    code: "BEAD_BUS2_SPEC_INVALID",
    status: null,
    title: "规格不合法",
    hint: "看失败详情逐条改规格（目标只有 L2 胜率区间，两位小数、宽度不小于两倍容差）；P1 不支持机制数量非 0 的规格",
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

type Extra = { key?: true; unit?: string; description?: string; required?: false };
const integer = (name: string, title: string, min: number, max: number, extra: Extra = {}) =>
  ({ name, title, type: "INTEGER", constraints: { min, max }, required: true, source: "MEASURED", ...extra }) as const;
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

/** 枚举属性的值与中文名，取自参数的同一份表。 */
const enumValues = (titles: Readonly<Record<string, string>>) =>
  Object.entries(titles).map(([value, title]) => ({ value, title }));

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
    constraints: { min_length: 1, max_length: WORD_MAX },
    required: false,
    source: "GIVEN",
    description,
  }) as const;

const ART_SIZE_VALUES = ART_SIZES.map((size) => ({ value: size.key, title: size.title }));

/** 画作（B2-0005）：调色板像素画，一像素一珠，透明为空格；按预设尺寸规整，只存一份原件（出关时再合并到 N）。 */
export const artwork = defineProduct({
  id: "artwork",
  title: "画作",
  description: "调色板像素画：一像素一颗珠子，透明为空格；按预设尺寸规整，颜色数不超过该尺寸的上限",
  attributes: [
    // 身份：名称、尺寸与怎么来的（B2-0005 §3.8）。手写的没有小故事与来源；凭证据重选与导入的没有画面、提示词与写画面
    // 模型；导入的没有生图模型。
    {
      name: "source_kind",
      title: "来源",
      type: "ENUM",
      enum_values: [
        { value: "generated", title: "通用生图" },
        { value: "imported", title: "外部导入" },
        { value: "procedural", title: "程序生图" },
        { value: "composed", title: "角色＋背景合成" },
      ],
      required: true,
      source: "GIVEN",
    },
    {
      name: "title",
      title: "名称",
      type: "STRING",
      constraints: { min_length: 1, max_length: ART_TITLE_MAX },
      required: true,
      source: "GIVEN",
      description: "写画面时起的中文名（手写或重选时由人给）；尺寸是属性，不进名称",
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
      name: "transparent",
      title: "透明留空",
      type: "BOOLEAN",
      required: true,
      source: "GIVEN",
      description: "开：单主体留空、允许空格；关：铺满，模型画整张不透明插画，整图切格，不允许空格（R60、R63）",
    },
    {
      name: "story_zh",
      title: "小故事",
      type: "STRING",
      constraints: { min_length: 1, max_length: STORY_MAX },
      required: false,
      source: "GIVEN",
      key: true,
      description: "写画面时写的一两句中文小故事；手写、重选与导入的为空",
    },
    {
      name: "subject_en",
      title: "英文主体",
      type: "STRING",
      constraints: { min_length: 1, max_length: SUBJECT_MAX },
      required: false,
      source: "GIVEN",
      description: "生图提示词里的画面主体原文，也是可读性评审的标准答案；重选与导入的为空",
    },
    {
      name: "scene_en",
      title: "英文其余部分",
      type: "STRING",
      constraints: { min_length: 1, max_length: SCENE_MAX },
      required: false,
      source: "GIVEN",
      description: "铺满时主体以外画什么（模型写的或手写的）；透明留空、模型认为不需要、重选与导入的为空",
    },
    {
      name: "brief",
      title: "补充要求",
      type: "STRING",
      constraints: { min_length: 1, max_length: BRIEF_MAX },
      required: false,
      source: "GIVEN",
      description: "出图时用户给写画面模型的补充要求原文；没给的为空",
    },
    {
      name: "character_pool",
      title: "角色池",
      type: "STRING",
      constraints: { min_length: 1, max_length: WORD_MAX },
      required: false,
      source: "GIVEN",
      description: "选中角色所在的池 id（数据文件 characters.json）",
    },
    word("character", "角色", "模型从抽到的候选里选中的角色（英文原文）"),
    word("pairing", "搭配", "模型从抽到的候选里选中的搭配（英文原文）"),
    {
      name: "pairing_kind",
      title: "搭配类型",
      type: "ENUM",
      enum_values: enumValues(PAIRING_KINDS),
      required: false,
      source: "GIVEN",
      description: "道具：角色带着或用着一件东西；场景：角色在一个地方（画面不画地方，用动作或道具暗示）",
    },
    {
      name: "prompt_version",
      title: "提示词版本",
      type: "INTEGER",
      constraints: { min: 1, max: 1_000 },
      required: false,
      source: "GIVEN",
    },
    {
      name: "prompt_craft",
      title: "画风工艺",
      type: "ENUM",
      enum_values: PROMPT_CRAFTS.enumValues(),
      required: false,
      source: "GIVEN",
      description: "选中候选所在原图的画法（R65）；重选、导入的为空",
    },
    {
      name: "prompt_craft_version",
      title: "画风工艺版本",
      type: "INTEGER",
      constraints: { min: 1, max: 1_000 },
      required: false,
      source: "GIVEN",
      description: "该画法的版本；重选、导入的为空",
    },
    vocabVersion(
      "出图时用的数据版本（角色池、搭配池、规则与写画面模板四个文件的短哈希；OpenAI 像素画链路再并上抽签池 pixel-look.json）；重选、导入的为空",
    ),
    model("text_model", "写画面模型", "挑角色与搭配、写名称、小故事与英文描述的文本模型；手写、重选与导入的为空"),
    model("image_model", "生图模型", "生成选中候选图的模型"),
    // 加工（B2-0005 §4.3，R64）：选中候选来自哪个加工工艺、改了多少格。
    {
      name: "process_craft",
      title: "加工工艺",
      type: "ENUM",
      enum_values: PROCESS_CRAFTS.enumValues(),
      required: false,
      source: "GIVEN",
      description: "选中候选的加工工艺；导入的为空",
    },
    {
      name: "process_craft_version",
      title: "加工工艺版本",
      type: "INTEGER",
      constraints: { min: 1, max: 1_000 },
      required: false,
      source: "GIVEN",
      description: "该加工工艺的版本；导入的为空",
    },
    integer("process_steps", "回环步数", 0, 1_000, {
      required: false,
      description: "选中候选的链路在固定段之后按画面读数又加工了几步（R65）；导入的为空",
    }),
    decimal("process_changed", "加工改动", 0, 1, {
      unit: "%",
      required: false,
      description: "加工改动的格子占全部珠子的比例（对照切格合并后的网格）；导入的为空",
    }),
    // 程序生图（B2-0016 §5）：候选实际用的结构旋钮（颜色数即 `colors`），只有程序生图有。
    integer("regions", "区域数", 1, 1_000, {
      required: false,
      description: "加权 Voronoi 的站点数，一个站点长成一个区域（镜像对称时是左半的区域数）；只有程序生图有",
    }),
    decimal("coupling", "Potts 耦合强度", -1_000, 1_000, {
      required: false,
      description: "着色时相邻块同色的倾向 β：负值倾向异色，正值倾向同色；只有程序生图有",
    }),
    integer("outline_width", "描边宽度", 0, 2, {
      required: false,
      description: "0 不描边，1 线宽 1，2 线宽 2；只有程序生图有",
    }),
    decimal("weight_sigma", "权重离散度", 0, 1_000, {
      required: false,
      description: "站点权重（生长速度）的对数标准差 σ，0 即等权；只有程序生图有",
    }),
    {
      name: "symmetry",
      title: "对称",
      type: "ENUM",
      enum_values: SYMMETRIES.map((value) => ({ value, title: SYMMETRY_TITLES[value] })),
      required: false,
      source: "GIVEN",
      description: "只有程序生图有",
    },
    // 像素画链路（B2-0016 §8）：清单里的链路记下自己的名字与版本。
    {
      name: "chain",
      title: "像素画链路",
      type: "ENUM",
      enum_values: CHAIN_INFOS.map((c) => ({ value: c.key, title: c.title })),
      required: false,
      source: "GIVEN",
      key: true,
      description: "出这张画的像素画链路（Job 类型去掉 bead_bus2. 前缀）；插画与程序生图链路为空",
    },
    {
      name: "chain_version",
      title: "链路版本",
      type: "INTEGER",
      constraints: { min: 1, max: 1_000 },
      required: false,
      source: "GIVEN",
      description: "该链路生成算法的版本",
    },
    // 取景（B2-0017 §1）：抽卡的付费出图与合成记下主体在画面里露多少。
    {
      name: "framing",
      title: "取景",
      type: "ENUM",
      enum_values: FRAMINGS.map((f) => ({ value: f, title: FRAMING_TITLES[f] })),
      required: false,
      source: "GIVEN",
      key: true,
      description: "主体在画面里露多少（抽卡或指定）；不抽卡的链路为空",
    },
    // 挑选（B2-0006 §10）：走共用选择器的链路记下用的挑选规则。
    {
      name: "pick_craft",
      title: "挑选规则",
      type: "ENUM",
      enum_values: PICK_CRAFTS.enumValues(),
      required: false,
      source: "GIVEN",
      description: "从候选里挑出这张的规则；插画链路暂未改走共用选择器，为空",
    },
    {
      name: "pick_craft_version",
      title: "挑选规则版本",
      type: "INTEGER",
      constraints: { min: 1, max: 1_000 },
      required: false,
      source: "GIVEN",
      description: "该挑选规则的版本",
    },
    // 画面：颜色、保真与层叠（B2-0005 §3.10，只读数，不拦截）。
    integer("colors", "颜色数", 1, PALETTE_SIZE, { key: true }),
    {
      name: "fidelity",
      title: "保真分",
      type: "DECIMAL",
      unit: "%",
      constraints: { min: 0, max: 1 },
      required: false,
      source: "MEASURED",
      key: true,
      description:
        "规整后的像素一致率（像素口径）；出关合并的保真分是逐格口径，不是同一个数；程序生图没有原图可比，为空（B2-0016 §2）",
    },
    {
      name: "edge_density",
      title: "边缘密度",
      type: "DECIMAL",
      unit: "%",
      constraints: { min: 0, max: 1 },
      required: true,
      source: "MEASURED",
      description: "相邻两珠颜色不同的比例；越高越层叠、点缀越多，过高则碎",
    },
    {
      name: "mean_region",
      title: "平均区域面积",
      type: "DECIMAL",
      unit: "珠",
      constraints: { min: 1, max: ART_CELLS_MAX },
      required: true,
      source: "MEASURED",
      description: "珠子数 ÷ 同色连通块数；越小越碎，越大越是大片平涂（进画面损失，38 宽按竞品定区间）",
    },
    // 画面规格（B2-0006 §8，R62、R65）：进损失的读数按画面模型的区间判命中，挑选按画面损失排；可选色只记录。
    {
      name: "picture_model",
      title: "画面模型",
      type: "ENUM",
      enum_values: [{ value: PICTURE_MODEL.key, title: PICTURE_MODEL.title }],
      required: true,
      source: "GIVEN",
      description: "判画面命中用的指标口径；模型名就是口径身份",
    },
    {
      ...integer("picture_model_version", "画面模型版本", 1, 1_000_000),
      source: "GIVEN",
      description: "产出时该模型的版本号（区间或实现修订）；改写区间后旧件不重判",
    },
    boolean("picture_hit", "画面命中", {
      key: true,
      description:
        "画面模型进损失的各项（p3：五段分支因子、大区域占比、平均区域面积、遮挡占比、孤立像素率、保真分）都在画面区间内；挑选按画面损失排",
    }),
    decimal("picture_loss", "画面损失", 0, undefined, {
      description: "各项越出画面区间的量 ÷ 该项尺度之和；0 即命中",
    }),
    decimal("choice", "分支因子", 0, PALETTE_SIZE, {
      description:
        "画面层模拟里每步从底边够得到的颜色数的均值；即平均分支因子，越高玩家可选越多（只记录；进损失的是五段分别量的分支因子）",
    }),
    ...CHOICE_BAND_TITLES.map((title, b) =>
      decimal(`choice_${b + 1}`, `分支因子·${title}`, 0, PALETTE_SIZE, {
        description: `画面层模拟按进度分五段，第 ${b + 1} 段（${title}）每步从底边够得到的颜色数的均值（进画面损失，只有下沿）`,
      }),
    ),
    decimal("big_share", "大区域占比", 0, 1, {
      unit: "%",
      description: "珠数超过 2 车的同色连通块合计占全部珠子；越高大片色块越多（进画面损失，只有上沿）",
    }),
    decimal("narrow", "低分支步占比", 0, 1, { unit: "%", description: "画面层模拟里可选颜色不超过 2 种的步数占比" }),
    decimal("occluded_share", "遮挡占比", 0, 1, {
      unit: "%",
      description: "只走空格与本色格从底边够不到的珠子占全部珠子；只有被别色挡住的珠子能让车等",
    }),
    decimal("top_region", "最大区域占比", 0, 1, {
      unit: "%",
      description: "最大同色连通块占全部珠子；越高越是大片色块（只记录）",
    }),
    decimal("row_colors", "每行颜色数", 0, PALETTE_SIZE, {
      description: "每行里至少 2 珠的颜色数，按行平均（只记录）",
    }),
    decimal("noise", "孤立像素率", 0, 1, { unit: "%", description: "四邻都不同色的珠子占比；越高越碎" }),
    decimal("locked", "门控占比", 0, 1, {
      unit: "%",
      description: "被一种颜色单独围住、够不到底边的珠子占比；底行占四分之一以上的背景色、地面色不算锁（只记录）",
    }),
    decimal("leak", "缺口敏感度", 0, 1, {
      unit: "%",
      description: "某种颜色补上 1–2 格断口后会新增锁住的珠子占比，取各色最大；越高越是轮廓没封口（只记录）",
    }),
    // 结构读数（B2-0006 §9）：评估器在画面读数之外加的几项，只记录；名字与出处见 B2-0006 指标总表。
    decimal("region_cv", "区域面积变异系数", 0, undefined, {
      description: "同色四连通区域面积（珠数）的变异系数（标准差 ÷ 均值）；越高区域大小越不均（只记录）",
    }),
    decimal("max_gate_share", "单锁最大门控占比", 0, 1, {
      unit: "%",
      description: "锁钥结构里单个锁（一种颜色）门控的珠子占比，取各色最大；与门控占比同口径（只记录）",
    }),
    decimal("color_entropy", "颜色分布熵", 0, 1, {
      description: "各色珠数的香农熵 ÷ ln(颜色数)（Pielou 均匀度）；1 即各色一样多（只记录）",
    }),
    decimal("outline_coverage", "描边覆盖率", 0, 1, {
      unit: "%",
      description: "区域边界（四邻异色的珠对）里含边界上最常见那一色的比例；整圈描边的画接近 1（只记录）",
    }),
    decimal("colorfulness", "色彩度", 0, undefined, {
      description:
        "Hasler–Süsstrunk 色彩度：珠子颜色在红绿、黄蓝两轴上的离散度加 0.3 倍均值；越高越艳、对比越大（只记录）",
    }),
    decimal("pattern_kl", "局部模式 KL 散度", 0, undefined, {
      description: "2×2 局部同色关系模式的分布与竞品合并分布的 KL 散度；越小局部纹理越像竞品（只记录）",
    }),
    decimal("area_w1", "区域面积分布距离", 0, undefined, {
      description:
        "珠数加权的区域面积（对数分桶）分布与竞品合并分布的 Wasserstein 距离；越小区域大小越像竞品（只记录）",
    }),
    integer("lock_depth", "锁钥嵌套深度", 0, PALETTE_SIZE, {
      description: "一颗珠子被几种颜色各自单独围住，取最大；要出去得先打开几道不同颜色的墙（只记录）",
    }),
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
    "character",
    "pairing",
    "story_zh",
    "image_model",
    "colors",
    "fidelity",
    "picture_hit",
    "choice",
    "big_share",
    "readable",
  ],
  media: { content: ["image/png"], report: [REPORT_MEDIA_TYPE] },
  // 合成的画作记下用的角色与背景（B2-0017 §5）；其余来源没有。
  sources: [
    { role: "sprite", title: "角色", product: "sprite", required: false },
    { role: "backdrop", title: "背景", product: "backdrop", required: false },
  ],
  validate_content: validateArtworkContent,
  appearance: { icon: "PICTURE", color: "MAGENTA" },
});

/** 角色（B2-0017 §3）：画面大小的透明层，角色画在它在画面里的位置；合成画作时直接盖在背景上。读数按角色评估判合格。 */
export const sprite = defineProduct({
  id: "sprite",
  title: "角色",
  description: "画面大小的透明层（一像素一珠）：角色按取景画在画面里的位置，被画边裁掉的部分没有；合成时直接盖在背景上",
  attributes: [
    {
      name: "title",
      title: "名称",
      type: "STRING",
      constraints: { min_length: 1, max_length: SPRITE_TITLE_MAX },
      required: true,
      source: "GIVEN",
      description: "主体（抽签或手写的英文原文）",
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
      name: "framing",
      title: "取景",
      type: "ENUM",
      enum_values: FRAMINGS.map((f) => ({ value: f, title: FRAMING_TITLES[f] })),
      required: true,
      source: "GIVEN",
      key: true,
      description: "角色在画面里露多少（抽卡或指定）",
    },
    {
      name: "interaction",
      title: "互动",
      type: "STRING",
      constraints: { min_length: 1, max_length: 200 },
      required: false,
      source: "GIVEN",
      description: "与大容器或大道具的互动（抽卡原文）；没有互动不填",
    },
    integer("colors", "颜色数", 1, PALETTE_SIZE, { key: true }),
    decimal("coverage", "覆盖率", 0, 1, { unit: "%", description: "角色珠子占画面格数的比例（取景越近越大）" }),
    decimal("noise", "孤立像素率", 0, 1, { unit: "%", description: "四邻都不同色（空格与画外算不同）的珠子占比" }),
    decimal("outline", "描边占比", 0, 1, {
      unit: "%",
      key: true,
      description: "剪影格（四邻有空格，画边不算）里深色格的比例；闭合的深描边让角色从背景里跳出来",
    }),
    decimal("fidelity", "保真分", 0, 1, { unit: "%", key: true, description: "还原后的像素一致率（像素口径）" }),
    {
      name: "sprite_model",
      title: "角色评估",
      type: "ENUM",
      enum_values: [{ value: SPRITE_MODEL.key, title: `角色评估 ${SPRITE_MODEL.key}` }],
      required: true,
      source: "GIVEN",
      description: "判角色合格用的指标口径",
    },
    {
      ...integer("sprite_model_version", "角色评估版本", 1, 1_000_000),
      source: "GIVEN",
      description: "产出时该评估的版本号；改写区间后旧件不重判",
    },
    boolean("sprite_hit", "角色合格", { key: true, description: "各读数都在角色评估的区间内" }),
    decimal("sprite_loss", "角色损失", 0, undefined, { description: "各项越出区间的量 ÷ 该项尺度之和；0 即合格" }),
    {
      name: "chain",
      title: "角色链路",
      type: "ENUM",
      enum_values: [{ value: OPENAI_SPRITE_ASSET.key, title: OPENAI_SPRITE_ASSET.title }],
      required: true,
      source: "GIVEN",
      key: true,
      description: "出这个角色的链路（Job 类型去掉 bead_bus2. 前缀）",
    },
    {
      name: "chain_version",
      title: "链路版本",
      type: "INTEGER",
      constraints: { min: 1, max: 1_000 },
      required: true,
      source: "GIVEN",
      description: "该链路生成算法的版本",
    },
    {
      name: "pick_craft",
      title: "挑选规则",
      type: "ENUM",
      enum_values: PICK_CRAFTS.enumValues(),
      required: true,
      source: "GIVEN",
      description: "从候选里挑出这个的规则",
    },
    {
      name: "pick_craft_version",
      title: "挑选规则版本",
      type: "INTEGER",
      constraints: { min: 1, max: 1_000 },
      required: true,
      source: "GIVEN",
      description: "该挑选规则的版本",
    },
    vocabVersion("抽卡用的数据版本（角色池等与 `pixel-look.json` 的摘要）"),
  ],
  title_attribute: "title",
  summary_attributes: ["size", "framing", "colors", "outline", "fidelity", "sprite_hit"],
  media: { content: ["image/png"], report: [REPORT_MEDIA_TYPE] },
  validate_content: validateSpriteContent,
  appearance: { icon: "STAR", color: "PURPLE" },
});

/** 背景（B2-0017 §3）：铺满的调色板像素画，不画角色；合成画作时垫在角色后面。读数按背景评估判合格，不合格不落件。 */
export const backdrop = defineProduct({
  id: "backdrop",
  title: "背景",
  description: "铺满的调色板像素画：一像素一珠、不画角色，格数等于预设尺寸；合成画作时垫在角色后面",
  attributes: [
    {
      name: "title",
      title: "名称",
      type: "STRING",
      constraints: { min_length: 1, max_length: BACKDROP_TITLE_MAX },
      required: true,
      source: "GIVEN",
      description: "场景（抽签原文）",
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
    integer("colors", "颜色数", 1, PALETTE_SIZE, { key: true }),
    decimal("hard_edges", "硬边占比", 0, 1, {
      unit: "%",
      description: "与上下左右某邻珠明度差够大的珠子占比；越高越吵，会和角色抢",
    }),
    decimal("mean_region", "平均区域面积", 1, ART_CELLS_MAX, {
      unit: "珠",
      description: "珠子数 ÷ 同色连通块数；只记录，不判（合成后区域多大由画作评估判）",
    }),
    decimal("noise", "孤立像素率", 0, 1, { unit: "%", description: "四邻都不同色的珠子占比" }),
    decimal("fidelity", "保真分", 0, 1, { unit: "%", key: true, description: "规整后的像素一致率（像素口径）" }),
    {
      name: "backdrop_model",
      title: "背景评估",
      type: "ENUM",
      enum_values: [{ value: BACKDROP_MODEL.key, title: "背景评估 b1" }],
      required: true,
      source: "GIVEN",
      description: "判背景合格用的指标口径",
    },
    {
      ...integer("backdrop_model_version", "背景评估版本", 1, 1_000_000),
      source: "GIVEN",
      description: "产出时该评估的版本号；改写区间后旧件不重判",
    },
    boolean("backdrop_hit", "背景合格", { key: true, description: "各读数都在背景评估的区间内" }),
    decimal("backdrop_loss", "背景损失", 0, undefined, { description: "各项越出区间的量 ÷ 该项尺度之和；0 即合格" }),
    {
      name: "chain",
      title: "背景链路",
      type: "ENUM",
      enum_values: [{ value: OPENAI_BACKDROP.key, title: OPENAI_BACKDROP.title }],
      required: true,
      source: "GIVEN",
      key: true,
      description: "出这张背景的链路（Job 类型去掉 bead_bus2. 前缀）",
    },
    {
      name: "chain_version",
      title: "链路版本",
      type: "INTEGER",
      constraints: { min: 1, max: 1_000 },
      required: true,
      source: "GIVEN",
      description: "该链路生成算法的版本",
    },
    {
      name: "pick_craft",
      title: "挑选规则",
      type: "ENUM",
      enum_values: PICK_CRAFTS.enumValues(),
      required: true,
      source: "GIVEN",
      description: "从候选里挑出这张的规则",
    },
    {
      name: "pick_craft_version",
      title: "挑选规则版本",
      type: "INTEGER",
      constraints: { min: 1, max: 1_000 },
      required: true,
      source: "GIVEN",
      description: "该挑选规则的版本",
    },
    vocabVersion("抽场景、配色用的抽签池数据版本（`pixel-look.json` 等数据文件的摘要）"),
  ],
  title_attribute: "title",
  summary_attributes: ["size", "colors", "hard_edges", "mean_region", "fidelity", "backdrop_hit"],
  media: { content: ["image/png"], report: [REPORT_MEDIA_TYPE] },
  validate_content: validateBackdropContent,
  appearance: { icon: "APPSTORE", color: "CYAN" },
});

const LEVEL_SIDE_MAX = LEVEL_LIMITS.side.max;
const LEVEL_CELLS_MAX = LEVEL_SIDE_MAX ** 2;
const optional = (attribute: AttributeDeclaration): AttributeDeclaration => ({ ...attribute, required: false });
/** 只记录的读数（R4、R38：不进规格、不定档）。 */
const RECORD_ONLY = "只记录（不进规格、不定档）";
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
      enum_values: DIFFICULTY_RULERS.enumValues(),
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

/**
 * 生成画作（B2-0005 §3，R36、R59）：按种子抽几个角色与搭配，一个低推理的 `texts.generate` 子 Job 挑一对并写画面，代码拼
 * 提示词；再并发买 `candidates` 张原图（每张一个可选的生图子 Job），切格合并后按加工工艺出若干候选，各自准入，挑一个。手写画面时不抽签、不写。
 */
export const artGenerate = defineJob({
  type: "bead_bus2.art_generate",
  title: "生成画作",
  description:
    "按种子从角色池、搭配池各抽几个候选（可指定池），文本模型按尺寸挑一个角色与一个搭配，写名称、小故事与一句英文画面描述（17×18 只写角色本身）；也可手写名称与英文描述。代码拼提示词（为网格设计的插画、构图、颜色数、英文描述与禁令），再按预设尺寸买原图（默认 1 张，可设 1–4），像素化、规整颜色数，按加工工艺（补线、拆块、明暗等）出若干候选并各自准入，全部候选按画面规格挑一个，都不准入即失败；默认用本机模型评审可读性，只记录、不参与准入与挑选",
  kind: "PRODUCTION",
  execution: "ORCHESTRATED",
  product: "artwork",
  max_items: 1,
  child_types: ["texts.generate", "images.generate", "images.match"],
  paid: true,
  errors: [
    "BEAD_BUS2_NO_WORDS",
    "BEAD_BUS2_WRITE_FAILED",
    "BEAD_BUS2_WRITE_INVALID",
    "BEAD_BUS2_NO_CANDIDATE",
    "BEAD_BUS2_ARTWORK_NOT_ADMITTED",
  ],
  params: ArtGenerateParams,
  steps: [
    { key: "draw", title: "抽角色与搭配" },
    { key: "prompt", title: "校验画面并拼提示词" },
    { key: "assess", title: "评估候选图" },
  ],
  // 一次写画面（120 s 的供应商超时）加并发生图子 Job（一次完整的供应商请求 180 s 加对象写入），都在这个截止之内。
  timeout_ms: 600_000,
  run: runArtGenerate,
});

/** 重选画作（B2-0005 §3）：凭已买的证据重跑管线，免费。 */
export const artSelect = defineJob({
  type: "bead_bus2.art_select",
  title: "重选画作",
  description:
    "凭已买的原图证据按预设尺寸重新像素化、规整、加工、准入并入库，名称由人给（免费，不再买图；不知道原画面与提示词）；可换加工工艺与种子比较",
  kind: "PRODUCTION",
  execution: "LEAF",
  product: "artwork",
  max_items: 1,
  errors: ["BEAD_BUS2_ARTWORK_NOT_ADMITTED"],
  params: ArtSelectParams,
  timeout_ms: 120_000,
  execute: executeArtSelect,
});

/**
 * 程序生图（B2-0016 §5）：按种子与结构旋钮直接构造网格，共用评估器评估、共用选择器挑选后落件；免费、可整段重跑。
 */
export const artProcedural = defineJob({
  type: "bead_bus2.art_procedural",
  title: "程序生图",
  description:
    "按种子与结构旋钮（颜色数、区域数、Potts 耦合强度、描边宽度、权重离散度、镜像对称）直接构造铺满的珠子网格：加权 Voronoi 区域生长分区、Potts 着色、按需描边；出若干候选（默认 4），用共用评估器量（准入、画面读数、结构读数，保真分缺项），按挑选规则挑出若干张（默认 2）落成画作。旋钮可给定值、区间或不填，区间与不填时按候选由种子抽；同参数同种子同图，免费",
  kind: "PRODUCTION",
  execution: "LEAF",
  product: "artwork",
  max_items: 16,
  errors: ["BEAD_BUS2_ARTWORK_NOT_ADMITTED"],
  params: ArtProceduralParams,
  timeout_ms: 120_000,
  execute: executeArtProcedural,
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
  products: [artwork, sprite, backdrop, level],
  jobs: [
    artGenerate,
    artSelect,
    artProcedural,
    ...CHAIN_JOBS,
    spriteOpenai,
    backdropOpenai,
    artSplitOpenai,
    levelMake,
    levelBuild,
    levelMeasure,
    levelsMake,
  ],
  allocators: [levelCurveAllocator],
  exporters: [levelsExporter],
  players: [levelPlayer, levelPreviewPlayer, artworkPlayer],
  errors: BEAD_BUS2_ERRORS,
  tools: TOOLS,
  // 登记表（ADR-0027 §9）：出画在前、出关在后，按链路顺序。
  registries: [PROMPT_CRAFTS, PROCESS_CRAFTS, PICK_CRAFTS, DIFFICULTY_RULERS],
});
