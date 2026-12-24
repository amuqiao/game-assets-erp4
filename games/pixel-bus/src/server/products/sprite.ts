import { defineProduct, REPORT_MEDIA_TYPE } from "@erp4/sdk";
import { PALETTE_SIZE } from "../../shared/index.ts";
import { OPENAI_SPRITE_ASSET, SPRITE_MODEL, SPRITE_TITLE_MAX, validateSpriteContent } from "../index.ts";
import { ART_SIZE_VALUES, boolean, cardAttribute, decimal, integer, vocabVersion } from "./attributes.ts";

/** 角色（B2-0017 §3）：画面大小的透明层，角色画在它在画面里的位置；合成画作时直接盖在背景上。读数按角色评估判合格。 */
export const sprite = defineProduct({
  id: "sprite",
  title: "画作角色",
  description: "画面大小的透明层（一像素一珠）：角色按取景画在画面里的位置，被画边裁掉的部分没有；合成时直接盖在背景上",
  attributes: [
    {
      name: "title",
      title: "名称",
      type: "STRING",
      constraints: { min_length: 1, max_length: SPRITE_TITLE_MAX },
      required: true,
      source: "GIVEN",
      description: "美术设计的角色名称",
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
      enum_values: [{ value: OPENAI_SPRITE_ASSET.key, title: OPENAI_SPRITE_ASSET.title }],
      required: true,
      source: "GIVEN",
      key: true,
      description: "出这个角色的链路（Job 类型去掉 pixel_bus. 前缀）",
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
  ],
  title_attribute: "title",
  summary_attributes: ["size", "colors", "outline", "sprite_hit"],
  media: { content: ["image/png"], report: [REPORT_MEDIA_TYPE] },
  sources: [
    { role: "creative_card", title: "创意卡", product: "creative_card", required: false, production_only: true },
  ],
  validate_content: validateSpriteContent,
  appearance: { icon: "STAR", color: "PURPLE" },
});
