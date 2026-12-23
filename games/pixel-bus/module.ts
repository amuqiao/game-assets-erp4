// Pixel Bus（pixel-bus）：正式游戏（B2-0001）。本文件只做装配：声明按主题放在 `src/server/` 下，
// 画作 / 角色 / 背景 / 关卡产品在 `products/`，出关 Job 在 `make/jobs.ts`，分配器与导出器在 `export/declarations.ts`。
// 设计见 `docs/`。
import { defineGame, modelAsset } from "@erp4/sdk";
import { AUDIO_JOBS, AUDIO_PRODUCTS } from "./src/server/audio/index.ts";
import { PIXEL_BUS_ERRORS } from "./src/server/errors.ts";
import { deliveryContract } from "./src/server/export/contract.ts";
import { levelAllocator, levelExporters } from "./src/server/export/declarations.ts";
import {
  ART_PREFERENCES,
  ASSET_CHAIN_JOBS,
  artSplitOpenai,
  CHAIN_JOBS,
  PAID_BATCH_JOBS,
  PICK_CRAFTS,
} from "./src/server/index.ts";
import { levelBuild, levelMake, levelMeasure, levelsMake } from "./src/server/make/jobs.ts";
import { orchardCoachJob } from "./src/server/model-builder.ts";
import { modelSkinJob, modelUiJob } from "./src/server/model-render.ts";
import { motionGenerate } from "./src/server/motion/job.ts";
import { proceduralMotion } from "./src/server/motion/product.ts";
import { artworkPlayer, levelPlayer, levelPreviewPlayer, motionPlayer } from "./src/server/players.ts";
import { artwork } from "./src/server/products/artwork.ts";
import { backdrop } from "./src/server/products/backdrop.ts";
import { level } from "./src/server/products/level.ts";
import { sprite } from "./src/server/products/sprite.ts";
import { DIFFICULTY_RULERS } from "./src/server/registries.ts";
import { levelRemeasure } from "./src/server/remeasure.ts";
import { homeImageFocus } from "./src/server/skin/home-focus.ts";
import { SKIN_JOBS, SKIN_PRODUCTS } from "./src/server/skin/index.ts";
import { skinPartsGenerate } from "./src/server/skin/parts.ts";
import { SKIN_SELECTION_JOBS, SKIN_SELECTION_PRODUCTS } from "./src/server/skin/selections.ts";
import { assetSheet, SHEET_JOBS } from "./src/server/skin/sheet.ts";
import { STUDIOS } from "./src/server/studios.ts";
import { STYLE_JOBS, STYLE_PRODUCTS } from "./src/server/style/index.ts";
import { homeTitleJob } from "./src/server/title-job.ts";
import { TOOLS } from "./src/server/tools/index.ts";
import { GAME_ID } from "./src/shared/game.ts";

// 外部（apps/server 测试、游戏测试）按这些名字引用声明，保持从 module.ts 可取。
export { PIXEL_BUS_ERRORS } from "./src/server/errors.ts";
export { levelAllocator, levelExporters } from "./src/server/export/declarations.ts";
export { levelBuild, levelMake, levelMeasure, levelsMake } from "./src/server/make/jobs.ts";
export { artworkPlayer, levelPlayer, levelPreviewPlayer } from "./src/server/players.ts";
export { artwork } from "./src/server/products/artwork.ts";
export { backdrop } from "./src/server/products/backdrop.ts";
export { level } from "./src/server/products/level.ts";
export { sprite } from "./src/server/products/sprite.ts";

export const pixelBusGame = defineGame({
  id: GAME_ID,
  title: "Pixel Bus",
  products: [
    artwork,
    sprite,
    backdrop,
    level,
    ...STYLE_PRODUCTS,
    assetSheet,
    modelAsset,
    ...SKIN_PRODUCTS,
    ...SKIN_SELECTION_PRODUCTS,
    ...AUDIO_PRODUCTS,
    proceduralMotion,
  ],
  jobs: [
    ...CHAIN_JOBS,
    ...ASSET_CHAIN_JOBS,
    artSplitOpenai,
    ...PAID_BATCH_JOBS,
    levelMake,
    levelRemeasure,
    levelBuild,
    levelMeasure,
    levelsMake,
    ...STYLE_JOBS,
    ...SKIN_JOBS,
    ...SKIN_SELECTION_JOBS,
    skinPartsGenerate,
    ...SHEET_JOBS,
    ...AUDIO_JOBS,
    modelSkinJob,
    modelUiJob,
    orchardCoachJob,
    homeTitleJob,
    motionGenerate,
    homeImageFocus,
  ],
  preferences: ART_PREFERENCES,
  allocators: [levelAllocator],
  asset_contracts: [deliveryContract],
  exporters: levelExporters,
  players: [levelPlayer, levelPreviewPlayer, artworkPlayer, motionPlayer],
  errors: PIXEL_BUS_ERRORS,
  tools: TOOLS,
  // 登记表（ADR-0027 §9）：出画在前、出关在后，按链路顺序。
  registries: [PICK_CRAFTS, DIFFICULTY_RULERS],
  studios: STUDIOS,
});
