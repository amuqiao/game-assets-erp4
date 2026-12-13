// `@erp4/sdk/asset-pack`：引擎无关的素材交付格式 `erp4.asset-pack`（ADR-0044）。游戏仓库的导入器用 `readAssetPack` 读包，
// 平台的导出器用 `buildAssetPack` 写包，两边共用同一份 schema 与跨条目规则。本子路径不用 `node:*`，可在任何 JS 运行时加载。

export {
  assetPackDocument,
  assetPackIndexBytes,
  buildEntries,
  entryPath,
  extensionOfMedia,
  type PackCell,
  type PackHeaderInput,
  type PackProblem,
} from "./build.ts";
export {
  ASSET_PACK_SCHEMA_FILE,
  ASSET_PACK_SCHEMA_ID,
  assetPackJsonSchema,
  assetPackJsonSchemaText,
} from "./json-schema.ts";
export {
  AssetPackError,
  type PackFiles,
  type ReadAssetPack,
  type ReadOptions,
  type RejectedEntry,
  readAssetPack,
  type SkippedEntry,
} from "./read.ts";
export * from "./schema.ts";
export { sha256Hex } from "./sha256.ts";
export { type AssetPackProblem, extensionProblems, pathProblem, validateEntries } from "./validate.ts";
