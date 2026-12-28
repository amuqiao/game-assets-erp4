// 画作管线（B2-0005）：只在服务端跑，PNG 编解码经 `@erp4/sdk/png`。出关用 `readArtworkPng` 读画作、`mergeToN` 按种子
// 取到的 N 现算合并（R28）、`artworkGridOf` 转成关卡内嵌画作；预设尺寸与颜色区间在 `sizes.ts`。
export * from "../../shared/artwork/admission.ts";
export * from "../../shared/artwork/color.ts";
export * from "../../shared/artwork/image.ts";
export * from "../../shared/artwork/merge.ts";
export * from "../../shared/artwork/sizes.ts";
export * from "../../shared/artwork/texture.ts";
export * from "./artwork-file.ts";
export * from "./backdrop.ts";
export * from "./benchmark.ts";
export { artImport, artImportBatch, CHAIN_INFOS, CHAIN_JOBS, RETIRED_CHAINS } from "./chains/index.ts";
export * from "./evaluate.ts";
export * from "./jobs.ts";
export { PICK_CRAFTS, pickArtworks } from "./pick-craft.ts";
export * from "./picture/index.ts";
export { artProcedural, executeArtProcedural, PROCEDURAL, SYMMETRIES, SYMMETRY_TITLES } from "./procedural/index.ts";
export { RIVAL_BENCHMARK, RIVAL_REFERENCE } from "./reference-data.ts";
export * from "./report.ts";
export * from "./sprite.ts";
export * from "./style.ts";
