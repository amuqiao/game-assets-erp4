// 背景本身是一件可复用的素材，程序生成和买图共用同一落件标准。
import { choice, defineJob, type GameContext, type z } from "@erp4/sdk";
import { JOB_NAMESPACE } from "../../../shared/game.ts";
import { type ChainInfo, singleParams } from "../chains/kit.ts";
import { BACKDROP_LANDING } from "../chains/pixel-openai/backdrop.ts";
import { step } from "../report-parts.ts";
import { ART_CRAFT_SIZES, artSizeByKey, layerPalette } from "../sizes.ts";
import { BACKDROP_THEMES, generateBackdrop } from "./backdrop.ts";

export const PROCEDURAL_BACKDROP: ChainInfo = {
  key: "backdrop_procedural",
  title: "程序绘制 · 主题场景",
  source_kind: "procedural",
  version: 3,
};
const params = singleParams(
  { theme: choice(BACKDROP_THEMES).meta({ title: "背景主题" }) },
  ART_CRAFT_SIZES.backdrop_procedural,
  "SCENE",
);
type Params = z.output<typeof params>;
export const backdropProcedural = defineJob({
  type: `${JOB_NAMESPACE}.${PROCEDURAL_BACKDROP.key}`,
  title: PROCEDURAL_BACKDROP.title,
  description: "免费绘制云海、花园或糖果镇场景，用于与画作角色合成。",
  kind: "PRODUCTION",
  execution: "LEAF",
  product: BACKDROP_LANDING.product,
  max_items: 1,
  params,
  examples: Object.entries(BACKDROP_THEMES).map(([theme, title]) => ({
    title,
    params: { size: "s38x52", theme, seed: 11 },
  })),
  errors: [BACKDROP_LANDING.notAdmitted],
  timeout_ms: 60_000,
  execute: async (ctx: GameContext<Params>, p: Params) => {
    const size = artSizeByKey(p.size);
    const seed = p.seed ?? ctx.seed();
    const theme = p.theme as keyof typeof BACKDROP_THEMES;
    const grid = generateBackdrop(size.width, size.height, BigInt(seed), theme, layerPalette(size).backgroundDefault);
    const title = `${BACKDROP_THEMES[theme]} #${seed}`;
    return BACKDROP_LANDING.finish(
      ctx,
      PROCEDURAL_BACKDROP,
      p,
      seed,
      { title, grid, fidelity: 1, detail: title },
      {
        before: [
          step("程序绘制", title, [
            { kind: "LIST", entries: ["直接按画幅生成调色板网格，无外部原图，原格保真分为 1。"] },
          ]),
        ],
      },
    );
  },
});
