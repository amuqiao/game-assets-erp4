import { defineProduct, REPORT_MEDIA_TYPE } from "@erp4/sdk";
import { DOCKS, PALETTE_SIZE } from "../../shared/index.ts";
import {
  ART_CELLS_MAX,
  ART_TITLE_MAX,
  CHAIN_INFOS,
  PICK_CRAFTS,
  PICTURE_MODEL,
  RETIRED_CHAINS,
  SYMMETRIES,
  SYMMETRY_TITLES,
  validateArtworkContent,
} from "../index.ts";
import { USAGES } from "../usage.ts";
import { ART_SIZE_VALUES, boolean, cardAttribute, decimal, integer, vocabVersion } from "./attributes.ts";

/** 五段可选色的段名（开局 → 残局，B2-0006 §8.9）。 */
const CHOICE_BAND_TITLES = ["开局", "前段", "中段", "后段", "残局"] as const;

/** 后来新增的读数：更早入库的画作没有，所以可选；新画作入库时仍逐项核对（`validateArtworkContent`）。 */
const added = { required: false } as const;

/** 画作（B2-0005）：调色板像素画，一像素一珠，透明为空格；按预设尺寸规整，只存一份原件（出关时再合并到 N）。 */
export const artwork = defineProduct({
  id: "artwork",
  review_required: true,
  review_tags: {
    approved: ["主体鲜明", "轮廓清晰", "层次分明", "配色协调", "细节完整", "适合出关"],
    rejected: ["主体难辨", "轮廓断裂", "层次混乱", "配色不佳", "细节过密", "规整失真"],
  },
  title: "关卡画作",
  description: "调色板像素画：一像素一颗珠子，透明为空格；按预设尺寸规整，颜色数不超过该尺寸的上限",
  attributes: [
    {
      name: "usage",
      title: "用途",
      type: "ENUM",
      enum_values: Object.entries(USAGES).map(([value, title]) => ({ value, title })),
      required: true,
      source: "GIVEN",
      key: true,
      description: "拿来干什么：正式制作、实验或竞品对照。决定能出哪种关卡；行不行看审核状态",
    },
    // 身份：名称、尺寸与怎么来的（B2-0005 §6）。
    {
      name: "source_kind",
      title: "来源",
      type: "ENUM",
      enum_values: [
        { value: "generated", title: "AI 生成" },
        { value: "imported", title: "外部导入" },
        { value: "procedural", title: "程序绘制" },
        { value: "composed", title: "素材合成" },
        { value: "cropped", title: "取景加工" },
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
      description: "美术设计给出的中文名（导入时由人给）；尺寸是属性，不进名称",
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
      description: "开：单主体留空、允许空格；关：铺满整张画，不允许空格（R60、R63）",
    },
    // 像素画链路（B2-0016 §7）：清单里的链路记下自己的名字与版本。
    {
      name: "chain",
      title: "生成工艺",
      type: "ENUM",
      enum_values: [...[...CHAIN_INFOS, ...RETIRED_CHAINS].map((c) => ({ value: c.key, title: c.title }))],
      required: false,
      source: "GIVEN",
      key: true,
      description: "出这张画的像素画链路（Job 类型去掉 pixel_bus. 前缀）",
    },
    {
      name: "chain_version",
      title: "工艺版本",
      type: "INTEGER",
      constraints: { min: 1, max: 1_000 },
      required: false,
      source: "GIVEN",
      description: "该链路生成算法的版本",
    },
    cardAttribute,
    vocabVersion(
      "出图时用的数据版本（卡池、词表、美术设计配置与内容规则的短哈希）；合成的沿用角色件，导入、程序构造的为空",
    ),
    // 挑选（B2-0006 §10）：走共用选择器的链路记下用的挑选规则。
    {
      name: "pick_craft",
      title: "挑选规则",
      type: "ENUM",
      enum_values: PICK_CRAFTS.enumValues(),
      required: false,
      source: "GIVEN",
      description: "从候选里挑出这张的规则；单张链路（付费出图、合成、导入）没有挑选，为空",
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
    // 画面：颜色、保真与层叠（B2-0005 §6，只读数，不拦截）。
    integer("colors", "色数", 1, PALETTE_SIZE, { key: true }),
    {
      name: "readable",
      title: "可读性",
      type: "ENUM",
      enum_values: [
        { value: "READABLE", title: "认得出" },
        { value: "DOUBTFUL", title: "存疑" },
      ],
      required: false,
      source: "MEASURED",
      key: true,
      description:
        "旧生图画作的评审读数：本机图文匹配模型在通用干扰题材里把卡的题材排第 1 为认得出，否则存疑。只记录，现行画作为空",
    },
    {
      name: "fidelity",
      title: "保真分",
      type: "DECIMAL",
      unit: "%",
      constraints: { min: 0, max: 1 },
      required: false,
      source: "MEASURED",
      key: true,
      description: "规整后的像素一致率（像素口径）；出关合并的保真分是逐格口径，不是同一个数",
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
      description: "每行里至少 2 珠的颜色数，按行平均（进画面损失）",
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
      description: "2×2 局部同色关系模式的分布与竞品合并分布的 KL 散度；越小局部纹理越像竞品（进画面损失）",
    }),
    decimal("area_w1", "区域面积分布距离", 0, undefined, {
      description:
        "珠数加权的区域面积（对数分桶）分布与竞品合并分布的 Wasserstein 距离；越小区域大小越像竞品（进画面损失）",
    }),
    decimal("flat_noise", "平坦区孤点占比", 0, 1, {
      ...added,
      unit: "%",
      description: "孤立珠里四邻同为一色的比例；点缀是画出来的，往平坦色块撒点会把它推高（进画面损失）",
    }),
    decimal("eff_colors", "有效色数", 0, PALETTE_SIZE, {
      ...added,
      description: "Hill 数 1 阶（颜色分布熵的指数）：颜色丰富、不是几色独大时高（进画面损失）",
    }),
    decimal("mirror", "左右镜像率", 0, 1, {
      ...added,
      unit: "%",
      description: "左半边珠子里与镜像位置同色的比例；竞品主体侧身、不对称（进画面损失）",
    }),
    decimal("edge_de", "边界平均色差", 0, undefined, {
      ...added,
      description: "区域边界上相邻两色的 CIEDE2000 色差均值；越高颜色撞得越鲜艳（进画面损失）",
    }),
    decimal("hard_edges", "硬边占比", 0, 1, {
      ...added,
      unit: "%",
      description: "四邻里有珠子与自己明度差 ≥ 25 的珠子占比；过高时背景铺满明暗硬边、主体跳不出来（进画面损失）",
    }),
    integer("lock_depth", "锁钥嵌套深度", 0, PALETTE_SIZE, {
      description: "一颗珠子被几种颜色各自单独围住，取最大；要出去得先打开几道不同颜色的墙（只记录）",
    }),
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
  summary_attributes: ["usage", "size", "colors", "source_kind", "picture_hit"],
  media: { content: ["image/png"], report: [REPORT_MEDIA_TYPE] },
  // 取景保留直接父件。删除在用的来源角色须先处理库存件（ADR-0043）。
  sources: [
    {
      role: "painting",
      title: "来源画作",
      product: "source_artwork",
      required: false,
      production_only: true,
      required_on_restore: true,
    },
    {
      role: "parent",
      title: "原关卡画作",
      product: "artwork",
      required: false,
      production_only: true,
      required_on_restore: true,
    },
    { role: "original", title: "转换原图", product: "reference_image", required: false, production_only: true },
    {
      role: "reference",
      title: "参考原画",
      product: "reference_image",
      required: false,
      production_only: true,
      reference: true,
    },
    { role: "creative_card", title: "创意卡", product: "creative_card", required: false, production_only: true },
    { role: "sprite", title: "角色", product: "sprite", required: false },
    { role: "backdrop", title: "背景", product: "backdrop", required: false },
  ],
  validate_content: validateArtworkContent,
  appearance: { icon: "PICTURE", color: "MAGENTA" },
});
