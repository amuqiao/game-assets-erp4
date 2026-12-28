import { choice, defineJob, type GameContext, type z } from "@erp4/sdk";
import { ART_CRAFT_SIZES, artSizeByKey } from "../../../../shared/artwork/sizes.ts";
import { JOB_NAMESPACE } from "../../../../shared/game.ts";
import { step } from "../../report-parts.ts";
import { type ChainInfo, finishSingle, singleParams } from "../kit.ts";
import { drawIcon, MOTIFS, type Motif } from "./draw.ts";
export const ICON: ChainInfo = { key: "art_icon", title: "像素图标绘制", version: 1, source_kind: "procedural" };
const params = singleParams(
  {
    motif: choice(MOTIFS)
      .default("ladybug")
      .meta({ title: "图案", description: "单个图案，四周透明留空。种子奇偶决定光照方向，双色瓢虫不带光照。" }),
  },
  ART_CRAFT_SIZES.art_icon,
  "SUBJECT",
);
type Params = z.output<typeof params>;
export const artIcon = defineJob({
  type: `${JOB_NAMESPACE}.${ICON.key}`,
  title: ICON.title,
  description: "免费绘制单主体关卡画作，适合教学关。按画幅直接绘制轮廓与色块，保留透明空格。",
  kind: "PRODUCTION",
  execution: "LEAF",
  product: "artwork",
  max_items: 1,
  params,
  examples: Object.entries(MOTIFS).map(([motif, title]) => ({ title, params: { size: "s17x18", motif, seed: 8 } })),
  errors: ["PIXEL_BUS_ARTWORK_NOT_ADMITTED"],
  timeout_ms: 60_000,
  execute: async (ctx: GameContext<Params>, p: Params) => {
    const size = artSizeByKey(p.size),
      seed = p.seed ?? ctx.seed();
    const motif = p.motif as Motif;
    const grid = drawIcon(size.width, size.height, motif, seed);
    const title = MOTIFS[motif];
    const detail = `${title} · ${size.title} · 透明留空`;
    return finishSingle(
      ctx,
      ICON,
      { ...p, composition: "SUBJECT" },
      seed,
      { title, grid, fidelity: null, detail },
      { before: [step("按格绘制", detail, [])] },
    );
  },
});
