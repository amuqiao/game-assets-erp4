import { choice, defineJob, type GameContext, type ProductionOutput, z } from "@erp4/sdk";
import { GAME_ID, JOB_NAMESPACE } from "../shared/game.ts";
import { ORCHARD_SOURCE_SHA256 } from "./orchard-release.ts";

export const OrchardCoachParams = z.strictObject({
  name: z.string().trim().min(1).max(120).meta({ title: "模型名称" }),
  paint: choice({ CORAL: "珊瑚红", TEAL: "青绿色" }).meta({ title: "涂装" }),
  luggage: z.boolean().meta({ title: "车顶行李" }),
});

export async function orchardCoach(
  ctx: GameContext<z.output<typeof OrchardCoachParams>>,
  params: z.output<typeof OrchardCoachParams>,
): Promise<ProductionOutput> {
  if (!ctx.buildModel) throw new Error("buildModel capability is not bound");
  const bytes = await ctx.buildModel();
  return {
    items: [
      {
        attributes: {
          name: params.name,
          origin: `${GAME_ID}/orchard_coach@1 sha256:${ORCHARD_SOURCE_SHA256}`,
          license: "Pixel Bus 项目自制，仅供项目使用。",
        },
        content: { bytes, media_type: "model/gltf-binary" },
      },
    ],
  };
}

export const orchardCoachJob = defineJob({
  type: `${JOB_NAMESPACE}.orchard_coach_v1`,
  title: "橘园小巴建模 v1",
  description: "使用已发布的橘园小巴建模器，按涂装和车顶行李生成一件独立 GLB 模型",
  kind: "PRODUCTION",
  execution: "LEAF",
  product: "model_asset",
  max_items: 1,
  timeout_ms: 160000,
  model_builder: {
    id: "orchard_coach",
    version: 1,
    source_sha256: ORCHARD_SOURCE_SHA256,
    params: (params) => ({ paint: params.paint, luggage: params.luggage }),
  },
  params: OrchardCoachParams,
  execute: orchardCoach,
});
