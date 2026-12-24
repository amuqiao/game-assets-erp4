import { defineProduct, REPORT_MEDIA_TYPE } from "@erp4/sdk";
import { PALETTE_SIZE } from "../../shared/index.ts";
import {
  ART_CELLS_MAX,
  BACKDROP_MODEL,
  BACKDROP_TITLE_MAX,
  OPENAI_BACKDROP,
  PROCEDURAL_BACKDROP,
  validateBackdropContent,
} from "../index.ts";
import { ART_SIZE_VALUES, boolean, cardAttribute, decimal, integer, vocabVersion } from "./attributes.ts";

/** 背景（B2-0017 §3）：铺满的调色板像素画，不画角色；合成画作时垫在角色后面。读数按背景评估判合格，不合格不落件。 */
export const backdrop = defineProduct({
  id: "backdrop",
  title: "画作背景",
  description: "铺满的调色板像素画：一像素一珠、不画角色，格数等于预设尺寸；合成画作时垫在角色后面",
  attributes: [
    {
      name: "title",
      title: "名称",
      type: "STRING",
      constraints: { min_length: 1, max_length: BACKDROP_TITLE_MAX },
      required: true,
      source: "GIVEN",
      description: "场景名称或程序主题与种子",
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
      name: "chain",
      title: "生成工艺",
      type: "ENUM",
      enum_values: [OPENAI_BACKDROP, PROCEDURAL_BACKDROP].map(({ key, title }) => ({ value: key, title })),
      required: true,
      source: "GIVEN",
      key: true,
      description: "出这张背景的链路（Job 类型去掉 pixel_bus. 前缀）",
    },
    {
      name: "chain_version",
      title: "工艺版本",
      type: "INTEGER",
      constraints: { min: 1, max: 1_000 },
      required: true,
      source: "GIVEN",
      description: "该链路生成算法的版本",
    },
    cardAttribute,
    vocabVersion("抽卡用的数据版本（卡池、词表、美术设计配置与内容规则的短哈希）"),
    integer("colors", "色数", 1, PALETTE_SIZE, { key: true }),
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
  ],
  title_attribute: "title",
  summary_attributes: ["size", "colors", "backdrop_hit"],
  media: { content: ["image/png"], report: [REPORT_MEDIA_TYPE] },
  sources: [
    { role: "creative_card", title: "创意卡", product: "creative_card", required: false, production_only: true },
  ],
  validate_content: validateBackdropContent,
  appearance: { icon: "APPSTORE", color: "CYAN" },
});
