// 只用于读取、追溯及恢复旧库存的合同。没有生产入口，不参与当前能力声明。
// 删除其中任何字段或枚举前，须按 ADR-0043 处理旧件与回收站的依赖。
import { PICK_CRAFTS } from "../art/pick-craft.ts";
import { cardAttribute, decimal, integer, vocabVersion } from "./attributes.ts";

/** 已停止的工艺，只解释库存件的生成记录。删除在用的枚举值会冻结整类关卡画作，不能再审核或出关。 */
export const HISTORICAL_ART_CHAINS = [
  { key: "art_procedural", title: "历史程序生图" },
  { key: "art_chibi", title: "历史程序 Q 版" },
  { key: "art_icon", title: "历史像素图标" },
  { key: "art_bead_import", title: "导入拼豆成品" },
  { key: "art_compose", title: "已有素材合成" },
  { key: "art_lab_convert", title: "实验 · 原图固定网格转换" },
  { key: "art_lab_perfect", title: "实验 · PerfectPixel 网格还原" },
  { key: "art_lab_pixeloe", title: "实验 · PixelOE 轮廓缩小" },
  { key: "art_lab_reference", title: "实验 · 参考图引导拼豆" },
  { key: "art_lab_direct", title: "实验 · 文字直绘像素矩阵" },
  { key: "art_lab_refine", title: "实验 · 绘制观察修订" },
  { key: "art_lab_scene", title: "实验 · 角色配几何背景" },
  { key: "art_lab_instruct", title: "实验 · 文字绘图指令" },
  { key: "art_lab_bead", title: "实验 · 拼豆原画" },
  { key: "art_lab_sketch", title: "实验 · 平涂简笔画" },
  { key: "art_lab_matrix", title: "实验 · 原格拼豆" },
  { key: "art_pixel_openai", title: "历史整图生成" },
] as const;

export const HISTORICAL_ART_ATTRIBUTES = [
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
    enum_values: [
      { value: "none", title: "不对称" },
      { value: "mirror", title: "左右对称" },
    ],
    required: false,
    source: "GIVEN",
    description: "只有程序生图有",
  },
] as const;

export const HISTORICAL_READABILITY_ATTRIBUTE = {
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
} as const;
