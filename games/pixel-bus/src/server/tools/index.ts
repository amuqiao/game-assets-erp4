// Pixel Bus 的工具（ADR-0027 §8）：一个工具一个文件，这里按对外顺序列出。增删工具只动这里的一行和对应文件；
// 本目录只被 `module.ts` 与测试引用（dependency-cruiser `game-tools-leaf`），删掉工具不会牵连管线与 Job。
import { artCardTool } from "./art-card.ts";
import { artworkCloseLinesTool } from "./artwork-close-lines.ts";
import { artworkComposeTool } from "./artwork-compose.ts";
import { artworkDecodeTool } from "./artwork-decode.ts";
import { artworkEvaluateTool } from "./artwork-evaluate.ts";
import { artworkPickTool } from "./artwork-pick.ts";
import { layerEvaluateTool } from "./layer-evaluate.ts";
import { levelPreflightTool } from "./level-preflight.ts";
import { modelBakePlanTool } from "./model-bake-plan.ts";
import { modelRenderPlanTool } from "./model-render-plan.ts";
import { motionPlanTool } from "./motion-plan.ts";
import { pictureReadingsTool } from "./picture-readings.ts";
import { productionCapabilitiesTool } from "./production-capabilities.ts";

export const TOOLS = [
  levelPreflightTool,
  productionCapabilitiesTool,
  artworkDecodeTool,
  pictureReadingsTool,
  artworkEvaluateTool,
  artworkPickTool,
  artworkComposeTool,
  artworkCloseLinesTool,
  artCardTool,
  layerEvaluateTool,
  modelRenderPlanTool,
  modelBakePlanTool,
  motionPlanTool,
];
