// 画作管线（B2-0005）：只在服务端跑，PNG 编解码经 `@erp4/sdk/png`。出关用 `readArtworkPng` 读画作、`mergeToN` 按种子
// 取到的 N 现算合并（R28）、`artworkGridOf` 转成关卡内嵌画作；预设尺寸与颜色区间在 `sizes.ts`。
export * from "./admission.ts";
export * from "./artwork-file.ts";
export * from "./backdrop.ts";
export * from "./benchmark.ts";
export { artImportBatch, CHAIN_INFOS, CHAIN_JOBS } from "./chains/index.ts";
export { BACKDROP_TITLE_MAX, backdropOpenai, OPENAI_BACKDROP } from "./chains/pixel-openai/backdrop.ts";
export { BATCH_IMAGES_MAX, entrySeeds } from "./chains/pixel-openai/batch.ts";
export { ASSET_CHAIN_JOBS, PAID_BATCH_JOBS, PAID_CHAINS } from "./chains/pixel-openai/paid-chains.ts";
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
export * from "./lines.ts";
export * from "./merge.ts";
export { PICK_CRAFTS, pickArtworks } from "./pick-craft.ts";
export * from "./picture/index.ts";
export * from "./pixelize.ts";
export * from "./preferences.ts";
export { backdropProcedural, PROCEDURAL_BACKDROP } from "./procedural/backdrop-job.ts";
export { artProcedural, executeArtProcedural, PROCEDURAL, SYMMETRIES, SYMMETRY_TITLES } from "./procedural/index.ts";
export { RIVAL_BENCHMARK, RIVAL_REFERENCE } from "./reference-data.ts";
export * from "./regions.ts";
export * from "./report.ts";
export * from "./review/readability.ts";
export * from "./sizes.ts";
export * from "./sprite.ts";
export * from "./style.ts";
export * from "./texture.ts";
