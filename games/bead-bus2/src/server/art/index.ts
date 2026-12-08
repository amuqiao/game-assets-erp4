// 画作管线（B2-0005）：只在服务端跑，PNG 编解码经 `@erp4/sdk/png`。出关用 `readArtworkPng` 读画作、`mergeToN` 按种子
// 取到的 N 现算合并（R28）、`artworkGridOf` 转成关卡内嵌画作；预设尺寸与颜色区间在 `sizes.ts`。
export * from "./admission.ts";
export * from "./artwork-file.ts";
export * from "./backdrop.ts";
export * from "./benchmark.ts";
export { CHAIN_EXAMPLES, CHAIN_INFOS, CHAIN_JOBS } from "./chains/index.ts";
export { BACKDROP_TITLE_MAX, backdropOpenai, OPENAI_BACKDROP } from "./chains/pixel-openai/backdrop.ts";
export {
  artPixelOpenaiBatch,
  BATCH_IMAGES_MAX,
  backdropOpenaiBatch,
  entrySeeds,
  spriteOpenaiBatch,
} from "./chains/pixel-openai/batch.ts";
export { artSplitOpenai } from "./chains/pixel-openai/split.ts";
export {
  OPENAI_SPRITE_ASSET,
  SPRITE_COLORS_MAX,
  SPRITE_TITLE_MAX,
  spriteOpenai,
} from "./chains/pixel-openai/sprite-openai.ts";
export * from "./color.ts";
export * from "./evaluate.ts";
export * from "./image.ts";
export * from "./jobs.ts";
export * from "./merge.ts";
export { PICK_CRAFTS, pickArtworks } from "./pick-craft.ts";
export * from "./picks.ts";
export * from "./picture/index.ts";
export * from "./pipeline.ts";
export * from "./preferences.ts";
export { executeArtProcedural, SYMMETRIES, SYMMETRY_TITLES } from "./procedural/index.ts";
export * from "./process/index.ts";
export * from "./prompt/index.ts";
export { RIVAL_BENCHMARK, RIVAL_REFERENCE } from "./reference-data.ts";
export * from "./report.ts";
export * from "./review/index.ts";
export * from "./sizes.ts";
export * from "./sprite.ts";
export * from "./style.ts";
export * from "./texture.ts";
