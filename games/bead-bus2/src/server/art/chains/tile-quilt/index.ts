// 像素画链路「瓦片拼接」（B2-0016 §7）：手画的 8×8 / 6×6 像素瓦片（花、叶、糖果、星、心、圆点等，带描边）按 Wang
// 瓦片式邻格约束与图像拼接的最小误差选块拼成忙碌背景，再放一个由瓦片放大组合、带闭合描边和可爱脸的大主体。做法见
// `quilt.ts`。纯程序、免费、确定。
import { choice, z } from "@erp4/sdk";
import { splitMix64 } from "../../../../shared/random.ts";
import { type ChainInfo, chainParams, defineLeafChain } from "../kit.ts";
import { quilt } from "./quilt.ts";
import { SUBJECT_TITLES } from "./tiles.ts";

export const TILE_QUILT: ChainInfo = {
  key: "art_tile_quilt",
  title: "瓦片拼接",
  version: 1,
  source_kind: "procedural",
};

const Params = chainParams(
  {
    subject: choice({ auto: "按种子抽", ...SUBJECT_TITLES })
      .default("auto")
      .meta({ title: "主体", description: "主体用哪块大瓦片放大" }),
    scale: z
      .int()
      .min(2)
      .max(4)
      .default(4)
      .meta({ title: "主体倍数", description: "主体瓦片放大几倍（2–4，默认 4）；按尺寸只取容得下的倍数" }),
    step: z
      .int()
      .min(6)
      .max(12)
      .default(7)
      .meta({ title: "点缀间距", description: "背景点缀格点的间距（格，6–12，默认 7）；越小背景越忙" }),
    pattern_scale: z
      .int()
      .min(1)
      .max(3)
      .default(2)
      .meta({ title: "底纹倍数", description: "底纹每个像素占几格（1–3，默认 2）" }),
  },
  { candidates: { min: 1, max: 16, default: 4 }, count: 1 },
);

/** 主体（8 × 倍数）两侧至少各留 3 格背景。 */
const fitScale = (scale: number, width: number) => Math.max(2, Math.min(scale, Math.floor((width - 6) / 8)));

export const artTileQuilt = defineLeafChain(
  {
    ...TILE_QUILT,
    description:
      "手画像素瓦片按邻格约束与最小误差选块拼成忙碌背景，再放一个由瓦片放大组合、带闭合描边的大主体；出若干候选（默认 4），共用评估器评估、共用选择器挑选后落件。免费、同参数同种子同图",
  },
  Params,
  (p, size, seed) =>
    splitMix64(BigInt(seed), p.candidates).map((s) => {
      const q = quilt(size.width, size.height, s, {
        step: p.step,
        scale: fitScale(p.scale, size.width),
        pattern_scale: p.pattern_scale,
        subject: p.subject,
      });
      return { grid: q.grid, fidelity: null, detail: q.detail };
    }),
);
