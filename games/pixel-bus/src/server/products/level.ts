import { type AttributeDeclaration, defineProduct, REPORT_MEDIA_TYPE } from "@erp4/sdk";
import {
  DOCKS,
  LEVEL_LIMITS,
  MECHANISM_KINDS,
  PALETTE,
  PALETTE_SIZE,
  SEAT_MAX,
  SIZE_PRESETS,
  SPEC_KEY_VALUES,
} from "../../shared/index.ts";
import { hasExactMeasurement, validateLevelContent } from "../level-content.ts";
import { DIFFICULTY_RULERS } from "../registries.ts";
import { USAGES } from "../usage.ts";
import { boolean, decimal, integer } from "./attributes.ts";
import { LEVEL_SLOT_SPEC } from "./level-slot-spec.ts";

const LEVEL_SIDE_MAX = LEVEL_LIMITS.side.max;
const LEVEL_CELLS_MAX = LEVEL_SIDE_MAX ** 2;
const optional = (attribute: AttributeDeclaration): AttributeDeclaration => ({ ...attribute, required: false });
/** 只记录的读数（R4、R38：不参与目标验收）。 */
const RECORD_ONLY = "只记录（不参与目标验收）";
const SIZE_VALUES = [...SIZE_PRESETS.map((p) => ({ value: p.key, title: `${p.width}×${p.height}` }))];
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
 * 关卡（B2-0003 §4 属性全表）：原件 `pixel-bus-level@2` 内嵌画作、车队、`level_seed` 与获胜见证；属性分标识、量 ★、
 * 机制 ★、指标、规格、画作几组。★ 项由原件推出，`validate_content` 核对；指标来自精测，可能未知（缺值即未知，Q3-2）；
 * 规格项与目标点来自出关准入，原件无法自证。
 */
export const level = defineProduct({
  id: "level",
  title: "关卡",
  description: "一关 Pixel Bus：画作的珠子、各列车队与一条获胜见证；属性记录量、机制、难度读数与生产时的规格",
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
      name: "usage",
      title: "用途",
      type: "ENUM",
      enum_values: Object.entries(USAGES).map(([value, title]) => ({ value, title })),
      required: true,
      source: "GIVEN",
      key: true,
      description: "为什么做这一关，默认跟画作走；只有正式制作的关能进册发布",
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
    integer("colors", "色数", 1, PALETTE_SIZE, { key: true }),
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
    boolean("teach_ok", "原生产教学验收"),
    optional(boolean("teach_structure", "满足教学构成")),
    integer("base_blind", "沿见证的盲发", 0, LEVEL_CELLS_MAX),
    // 难度（精测；B2-0008 §1、§7）：难度模型胜率是生产目标验收依据，其余只记录。模拟类读数按局数跑完；求解类读数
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
        description: "难度模型玩家的精测胜率（l2：普通玩家只看前两排、前瞻 2 步，512 局），按精确胜局与总局计算",
      }),
    ),
    optional(integer("win_wins", "模型胜局数", 0, 1_000_000)),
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
    boolean("spec_hit", "原生产命中", { key: true }),
  ],
  title_attribute: "title",
  summary_attributes: ["usage", "size", "steps", "difficulty_model", "win_rate", "spec_hit"],
  media: { content: ["application/json"], report: [REPORT_MEDIA_TYPE] },
  sources: [
    { role: "artwork", title: "画作", product: "artwork", required: true },
    { role: "measured_from", title: "重测前的关卡", product: "level", required: false, production_only: true },
  ],
  // 严格读取关卡、重放见证并核对 ★ 属性；调色板用全游戏的 25 色（与画作同一张表）。
  validate_content: (content, attributes) =>
    validateLevelContent(
      content,
      attributes,
      PALETTE.map((p) => p.hex),
    ),
  album_review_note: (attributes) =>
    attributes.usage !== "production"
      ? "用途不是正式制作，不能发布"
      : hasExactMeasurement(attributes)
        ? null
        : "未完成精测",
  slot_spec: LEVEL_SLOT_SPEC,
  appearance: { icon: "CAR", color: "ORANGE" },
});
