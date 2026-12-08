// Job 接入测试（ADR-0027 §7）：bead-bus2 声明的每个 Job 类型经 SDK 的 runJob 夹具跑通、同输入同种子同产出、批量的计划
// 合法、每个类型（含内部子类型 level_build / level_measure）都被执行到。与 `conformance.test.ts`（出关组件合格测试，
// B2-0014 §1.1）是两回事。用例用最小尺寸与最少候选，守 unit 单例 5 秒上限。

import { encodePng } from "@erp4/sdk/png";
import { type ChildCall, describeJobContract } from "@erp4/sdk/testing";
import { beadBus2Game } from "../../module.ts";
import { artworkPng } from "../../src/server/art/artwork-file.ts";
import { CHAIN_EXAMPLES } from "../../src/server/index.ts";
import { calmBackdropGrid, outlinedSpriteGrid, pixelArtGrid, renderFakeAi } from "./chains/pixel-openai/render.ts";
import { snowman } from "./support/images.ts";
import { evidence } from "./support/jobs.ts";
import { CAT, OUT } from "./support/llm-outputs.ts";
import { artworkInput } from "./support/make.ts";
import { PIXEL_STORY, textsResult, writtenPictureFor } from "./support/plans.ts";
import { presetGrid } from "./support/presets.ts";

const art = artworkInput("s17x18", "猫");
/** 合成的输入件：画面大小的角色层或背景（属性只给合成读的几项）。 */
const layerInput = (
  item_id: string,
  product: string,
  grid: Parameters<typeof artworkPng>[0],
  attributes: Record<string, string>,
) => ({
  item_id,
  product,
  attributes: { size: "s38x52", ...attributes },
  content: artworkPng(grid),
  media_type: "image/png",
});
const pixelArt = () =>
  encodePng(
    renderFakeAi(pixelArtGrid(38, 52, 3n), { scale: 6, jitter: 0.15, blur: 1, shift: 4, noise: 2, seed: 1n }).image,
  );
// 平台子 Job `images.generate` 的替身：成功并给出证据 ev-1（证据字节在用例的 evidence 里）。
const SPRITE_PNG = encodePng(
  renderFakeAi(outlinedSpriteGrid(38, 52), { scale: 12, jitter: 0.15, blur: 1, shift: 4, noise: 2, seed: 1n }).image,
);
const BACKDROP_PNG = encodePng(
  renderFakeAi(calmBackdropGrid(), { scale: 10, jitter: 0.15, blur: 1, shift: 6, noise: 4, seed: 5n }).image,
);
const images = async () => ({ result: { evidence_id: "ev-1", model: "fake-flat" } });
// 平台子 Job `images.match` 的替身（可读性评审）：真题材（第一条标签）概率最高。
const match = async (call: ChildCall) => {
  const labels = (call.params as { labels: string[] }).labels;
  return {
    result: { model: "fake-match", probabilities: labels.map((_, i) => (i === 0 ? 0.5 : 0.5 / (labels.length - 1))) },
  };
};
// 平台子 Job `texts.generate` 的替身：按请求的输出名给一份合格的画面（art_generate）或故事（像素链路）。
const texts = async (call: ChildCall) => {
  const name = (call.params as { output: { name: string } }).output.name;
  return { result: textsResult(name === "bead_story_illustration" ? writtenPictureFor(call.params) : PIXEL_STORY) };
};

describeJobContract(beadBus2Game, [
  {
    name: "art_generate (drawn, one candidate)",
    type: "bead_bus2.art_generate",
    params: { size: "s17x18", pools: { subject: ["animals", "fantasy-creatures"] }, seed: 7, candidates: 1 },
    evidence: [evidence("ev-1", snowman())],
    stubs: { "images.generate": images, "images.match": match, "texts.generate": texts },
  },
  {
    name: "art_select",
    type: "bead_bus2.art_select",
    params: { title: "雪人", evidence: ["ev-1"], size: "s17x18" },
    evidence: [evidence("ev-1", snowman())],
  },
  {
    name: "art_procedural (two candidates, pick one)",
    type: "bead_bus2.art_procedural",
    params: { size: "s38x52", candidates: 2, count: 1, seed: 7, outline_width: 0 },
  },
  // 像素画链路（B2-0016 §7）：LEAF 链路按清单里的最小参数逐条跑；复用证据的链路读 ev-1（一张不透明插画夹具）。
  ...CHAIN_EXAMPLES.map((c) => ({
    name: c.type,
    type: c.type,
    params: c.params,
    evidence: [evidence("ev-1", snowman())],
  })),
  // 导入：原图随参数传入（一格一像素的 38×52 夹具）。
  {
    name: "art_import (one-cell-per-pixel picture)",
    type: "bead_bus2.art_import",
    params: {
      image: Buffer.from(artworkPng(presetGrid("s38x52"))).toString("base64"),
      title: "夹具",
      source: "测试夹具",
      seed: 7,
    },
  },
  // 文本模型链路：`texts.generate` 替身给手写的图元清单 / 主体网格。
  {
    name: "art_llm_shapes (one candidate)",
    type: "bead_bus2.art_llm_shapes",
    params: { candidates: 1, count: 1, seed: 7 },
    stubs: { "texts.generate": async () => ({ result: textsResult(CAT) }) },
  },
  {
    name: "art_llm_grid (one candidate)",
    type: "bead_bus2.art_llm_grid",
    params: { candidates: 1, count: 1, seed: 7 },
    stubs: { "texts.generate": async () => ({ result: textsResult(OUT) }) },
  },
  // 付费像素画链路：生图子 Job 的替身给一张仿生图（铺满的像素画 / 透明底的角色）。
  {
    name: "art_pixel_openai",
    type: "bead_bus2.art_pixel_openai",
    params: { seed: 7 },
    evidence: [evidence("ev-1", pixelArt())],
    stubs: { "images.generate": images, "texts.generate": texts },
  },
  {
    name: "sprite_openai",
    type: "bead_bus2.sprite_openai",
    params: { seed: 7 },
    // 角色件要过角色评估：给一个有闭合描边的透明底小人。
    evidence: [evidence("ev-1", SPRITE_PNG)],
    stubs: { "images.generate": images, "texts.generate": texts },
  },
  {
    name: "backdrop_openai",
    type: "bead_bus2.backdrop_openai",
    params: { seed: 7 },
    // 背景件要过背景评估：给一张安静的拼色背景。
    evidence: [evidence("ev-1", BACKDROP_PNG)],
    stubs: { "images.generate": images, "texts.generate": texts },
  },
  // 付费出图的批量：只跑 plan（条目参数过单张的参数解析）与第 1 条（单张）。
  {
    name: "art_pixel_openai_batch",
    type: "bead_bus2.art_pixel_openai_batch",
    params: { seed: 7, n: 2 },
    evidence: [evidence("ev-1", pixelArt())],
    stubs: { "images.generate": images, "texts.generate": texts },
  },
  {
    name: "sprite_openai_batch",
    type: "bead_bus2.sprite_openai_batch",
    params: { seed: 7, n: 2 },
    evidence: [evidence("ev-1", SPRITE_PNG)],
    stubs: { "images.generate": images, "texts.generate": texts },
  },
  {
    name: "backdrop_openai_batch",
    type: "bead_bus2.backdrop_openai_batch",
    params: { seed: 7, n: 2 },
    evidence: [evidence("ev-1", BACKDROP_PNG)],
    stubs: { "images.generate": images, "texts.generate": texts },
  },
  {
    name: "art_compose",
    type: "bead_bus2.art_compose",
    params: { sprite: "sp-1", backdrop: "bd-1", seed: 7 },
    inputs: {
      sprite: [layerInput("sp-1", "sprite", outlinedSpriteGrid(38, 52), { title: "a cat", framing: "full" })],
      backdrop: [layerInput("bd-1", "backdrop", calmBackdropGrid(), { title: "a room" })],
    },
  },
  {
    // 子任务（角色层、背景、合成）各有自己的用例；这里用替身给出件 id。
    name: "art_split_openai",
    type: "bead_bus2.art_split_openai",
    params: { seed: 7 },
    stubs: {
      "texts.generate": texts,
      ...Object.fromEntries(
        ["sprite_openai", "backdrop_openai", "art_compose"].map((key) => [
          `bead_bus2.${key}`,
          async () => ({ result: { items: [{ item_id: `${key}-1`, rank: 1, recommended: true, matched: null }] } }),
        ]),
      ),
    },
  },
  {
    // 最小尺寸、一个候选、小评估上限；level_build / level_measure 子 Job 由夹具真实执行。
    name: "level_make (s17x18, one candidate)",
    type: "bead_bus2.level_make",
    params: { artwork: art.item_id, spec: "easy", seed: 7, candidates: 1, config: { stop: { evaluations: 10 } } },
    inputs: { artwork: [art] },
  },
  {
    name: "levels_make",
    type: "bead_bus2.levels_make",
    params: { entries: [{ artwork: art.item_id, spec: "easy", seed: 7 }], seed: 1, candidates: 1, count: 1 },
    inputs: { artwork: [art] },
  },
]);
