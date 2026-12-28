// Pixel Bus（pixel-bus）：正式游戏（B2-0001）。本文件只做装配：声明按主题放在 `src/server/` 下，
// 产品按领域在 `products/`、`skin/`、`style/`、`audio/`、`motion/` 声明，关卡分配与导出见 `export/declarations.ts`。
// 设计见 `docs/`。

import { type AnyJobDeclaration, defineGame, modelAsset, type ProductionMethod } from "@erp4/sdk";
import { artProcess, artProcessBatch } from "./src/server/art/chains/process/index.ts";
import { routeInfo } from "./src/server/art/chains/routes.ts";
import { audioBatch, audioConformBatch, audioDesign, audioGenerateBatch } from "./src/server/audio/batch.ts";
import { AUDIO_JOBS, AUDIO_PRODUCTS } from "./src/server/audio/index.ts";
import { PIXEL_BUS_ERRORS } from "./src/server/errors.ts";
import { deliveryContract } from "./src/server/export/contract.ts";
import { levelAllocator, levelExporter } from "./src/server/export/declarations.ts";
import { artImport, artImportBatch, CHAIN_JOBS, PICK_CRAFTS } from "./src/server/index.ts";
import { levelBuild, levelMake, levelMeasure, levelsMake } from "./src/server/make/jobs.ts";
import { modelSkinJob, modelUiJob } from "./src/server/model-render.ts";
import { motionGenerate } from "./src/server/motion/job.ts";
import { proceduralMotion } from "./src/server/motion/product.ts";
import { artworkPlayer, levelPlayer, levelPreviewPlayer, motionPlayer } from "./src/server/players.ts";
import { artwork } from "./src/server/products/artwork.ts";
import { backdrop } from "./src/server/products/backdrop.ts";
import { level } from "./src/server/products/level.ts";
import { sourceArtwork } from "./src/server/products/source-artwork.ts";
import { sprite } from "./src/server/products/sprite.ts";
import { DIFFICULTY_RULERS } from "./src/server/registries.ts";
import { levelRemeasure } from "./src/server/remeasure.ts";
import { homeImageFocus } from "./src/server/skin/home-focus.ts";
import { SKIN_JOBS, SKIN_PRODUCTS } from "./src/server/skin/index.ts";
import { SKIN_SELECTION_JOBS, SKIN_SELECTION_PRODUCTS } from "./src/server/skin/selections.ts";
import { SERIES_JOBS } from "./src/server/skin/series.ts";
import { assetSheet, SHEET_JOBS } from "./src/server/skin/sheet.ts";
import { sheetCompose } from "./src/server/skin/sheet-compose.ts";
import { STUDIOS } from "./src/server/studios.ts";
import { STYLE_JOBS, STYLE_PRODUCTS } from "./src/server/style/index.ts";
import { homeTitleJob } from "./src/server/title-job.ts";
import { TOOLS } from "./src/server/tools/index.ts";
import { ART_CRAFT_SIZES, artSizeByKey } from "./src/shared/artwork/sizes.ts";
import { GAME_ID } from "./src/shared/game.ts";

// 外部（apps/server 测试、游戏测试）按这些名字引用声明，保持从 module.ts 可取。
export { PIXEL_BUS_ERRORS } from "./src/server/errors.ts";
export { levelAllocator, levelExporter } from "./src/server/export/declarations.ts";
export { levelBuild, levelMake, levelMeasure, levelsMake } from "./src/server/make/jobs.ts";
export { artworkPlayer, levelPlayer, levelPreviewPlayer } from "./src/server/players.ts";
export { artwork } from "./src/server/products/artwork.ts";
export { backdrop } from "./src/server/products/backdrop.ts";
export { level } from "./src/server/products/level.ts";
export { sprite } from "./src/server/products/sprite.ts";

import { creativeCardBatch, creativeCardMake } from "./src/server/card/concept-job.ts";
import { creativeCard } from "./src/server/products/creative-card.ts";

const jobs: readonly AnyJobDeclaration[] = [
  creativeCardMake,
  creativeCardBatch,
  ...CHAIN_JOBS,
  artImportBatch,
  artProcessBatch,
  levelMake,
  levelRemeasure,
  levelBuild,
  levelMeasure,
  levelsMake,
  ...STYLE_JOBS,
  ...SKIN_JOBS,
  ...SKIN_SELECTION_JOBS,
  ...SHEET_JOBS,
  sheetCompose,
  ...SERIES_JOBS,
  ...AUDIO_JOBS,
  audioBatch,
  audioGenerateBatch,
  audioConformBatch,
  modelSkinJob,
  modelUiJob,
  homeTitleJob,
  motionGenerate,
  homeImageFocus,
];

// 按公开产物建入口，批量关系直接读执行合同。只在这里指定用途和多产物的主产品。
const productionMethods: ProductionMethod[] = jobs
  .filter((j) => (j.kind === "PRODUCTION" || j.kind === "COMPOSITE") && j.visibility !== "INTERNAL")
  .map(({ type }) => {
    const batch = jobs.find((j) => j.kind === "BATCH" && j.visibility !== "INTERNAL" && j.entry_type === type);
    const preferred = type === levelMake.type || type === artImport.type;
    const craft = type.slice(type.indexOf(".") + 1);
    const sizes = ART_CRAFT_SIZES[craft as keyof typeof ART_CRAFT_SIZES];
    const program = sizes !== undefined && type !== artImport.type && type !== artProcess.type;
    return {
      type,
      ...(sizes
        ? {
            route: {
              code: routeInfo(craft).code,
              family: routeInfo(craft).family,
              output: { attribute: "chain", value: craft },
            },
            axis: {
              key: "artwork_size",
              title: "画作尺寸",
              parameter: "size",
              values: [...sizes]
                .sort((a, b) => {
                  const x = artSizeByKey(a),
                    y = artSizeByKey(b);
                  return x.width * x.height - y.width * y.height;
                })
                .map((value) => ({ value, title: artSizeByKey(value).title })),
            },
          }
        : {}),
      ...(batch ? { batch_type: batch.type } : {}),
      ...(type === homeTitleJob.type || SERIES_JOBS.some((job) => job.type === type)
        ? { related_product_ids: [modelAsset.id] }
        : {}),
      ...(type === sheetCompose.type ? { primary_product_id: assetSheet.id } : {}),
      // 程序画只供自测与标定，正式画作走导入或取景（B2-0020）。
      purpose: program ? "CALIBRATION" : preferred ? "PREFERRED" : "STANDARD",
    };
  });

export const pixelBusGame = defineGame({
  id: GAME_ID,
  title: "Pixel Bus",
  products: [
    sourceArtwork,
    artwork,
    creativeCard,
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
  jobs,
  production_methods: productionMethods,
  allocators: [levelAllocator],
  audio_design: audioDesign,
  asset_contracts: [deliveryContract],
  exporters: [levelExporter],
  players: [levelPlayer, levelPreviewPlayer, artworkPlayer, motionPlayer],
  errors: PIXEL_BUS_ERRORS,
  tools: TOOLS,
  // 登记表（ADR-0027 §9）：出画在前、出关在后，按链路顺序。
  registries: [PICK_CRAFTS, DIFFICULTY_RULERS],
  studios: STUDIOS,
});
