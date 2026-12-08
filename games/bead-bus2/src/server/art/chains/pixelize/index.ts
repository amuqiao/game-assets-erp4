// 像素画链路「像素化重绘」（B2-0016 §7）：复用平台里已有的插画证据（以前插画链路买过的高清插画，免费），用保轮廓的
// 像素化重做成铺满的豆子网格。做法见 `pixelize.ts`（PixelOE 轮廓扩张 + 对比度感知降采样，或先抠描边层再降采样颜色层、
// 最后叠回 1 珠描边，默认两者结合）。候选 = 证据 × 亚格平移（1/3 格，不平移的排第一，其余按种子排）；免费、确定。
import { choice, defineJob, evidenceRef, type GameContext, z } from "@erp4/sdk";
import { decodePng, PngError, type RgbaImage } from "@erp4/sdk/png";
import { SplitMix64 } from "../../../../shared/random.ts";
import { CUT_SHIFTS, centerFrame, shiftFrame, transparentPixels } from "../../image.ts";
import { artSizeByKey } from "../../sizes.ts";
import { type ChainCandidate, type ChainCommon, type ChainInfo, chainParams, finishChain } from "../kit.ts";
import { type PixelizeMethod, pixelize } from "./pixelize.ts";

export const PIXELIZE: ChainInfo = {
  key: "art_pixelize",
  title: "像素化重绘",
  version: 2,
  source_kind: "generated",
};

/** 证据张数上限。 */
const EVIDENCE_MAX = 8;
const METHODS = {
  hybrid: "结合：轮廓扩张后降采样作颜色层，叠回 1 珠描边",
  lines: "描边层 + 颜色层：颜色只取非线条像素",
  expand: "PixelOE：轮廓扩张 + 对比度感知降采样，不另画描边",
} as const satisfies Readonly<Record<PixelizeMethod, string>>;

const Params = chainParams(
  {
    evidence: z
      .array(evidenceRef())
      .min(1)
      .max(EVIDENCE_MAX)
      .meta({ title: "插画证据", description: `已买的不透明插画（1–${EVIDENCE_MAX} 张），免费复用` }),
    method: choice(METHODS).default("hybrid").meta({ title: "做法", description: "像素化的做法；默认结合两者" }),
    colors: z.int().min(6).max(16).default(11).meta({ title: "颜色数", description: "合并到几色（6–16，默认 11）" }),
    patch: z
      .int()
      .min(4)
      .max(12)
      .default(8)
      .meta({ title: "工作像素", description: "每格在工作图上的像素边长（4–12，默认 8）；越大越慢、细节判断越准" }),
    thickness: z
      .int()
      .min(1)
      .max(4)
      .default(2)
      .meta({ title: "扩张像素", description: "轮廓扩张时腐蚀 / 膨胀的迭代次数（1–4，默认 2），越大细线越粗" }),
  },
  { candidates: { min: 1, max: 16, default: 3 }, count: 1 },
);
type P = z.output<typeof Params>;

/** 线条判定（`lines` / `hybrid`）：L* ≤ 35 且比局部中位暗 15 以上的像素；一格线条占比 ≥ 15% 即描边格。 */
const LINE_LIGHTNESS = 35;
const LINE_SHARE = 0.15;

/** 平移顺序：不平移的排第一，其余按种子洗牌。 */
function shiftOrder(seed: number) {
  const rest = CUT_SHIFTS.slice(1);
  const rng = new SplitMix64(BigInt(seed));
  for (let i = rest.length - 1; i > 0; i--) {
    const j = rng.below(i + 1);
    [rest[i], rest[j]] = [rest[j] as (typeof rest)[number], rest[i] as (typeof rest)[number]];
  }
  return [CUT_SHIFTS[0] as (typeof CUT_SHIFTS)[number], ...rest];
}

/** 第 i 个候选：第 i mod n 张证据、第 ⌊i / n⌋ 种平移（加候选数不改前面的候选）。 */
export function pixelizeCandidates(images: readonly RgbaImage[], p: P, seed: number): ChainCandidate[] {
  const size = artSizeByKey(p.size);
  const shifts = shiftOrder(seed);
  return Array.from({ length: p.candidates }, (_, i) => {
    const image = images[i % images.length] as RgbaImage;
    const shift = shifts[Math.floor(i / images.length) % shifts.length] as (typeof shifts)[number];
    const frame = shiftFrame(
      centerFrame(image.width, image.height, size.width, size.height),
      size.width,
      size.height,
      shift,
    );
    const out = pixelize(image, frame, size.width, size.height, {
      method: p.method,
      patch: p.patch,
      colors: p.colors,
      thickness: p.thickness,
      line_lightness: LINE_LIGHTNESS,
      line_share: LINE_SHARE,
    });
    return {
      grid: out.grid,
      fidelity: out.fidelity,
      detail: `证据 ${(i % images.length) + 1}、平移 (${shift.join(",")})/3 格、${p.method}、描边 ${out.outline_cells} 格`,
    };
  });
}

/** 读证据并解码；不是 PNG 或有透明像素即不准入（铺满要不透明的整张插画）。 */
async function readImages(ctx: GameContext<P>, ids: readonly string[]): Promise<RgbaImage[]> {
  const images: RgbaImage[] = [];
  for (const [index, id] of ids.entries()) {
    const evidence = await ctx.readEvidence(id);
    let image: RgbaImage;
    try {
      image = decodePng(evidence.content);
    } catch (error) {
      if (error instanceof PngError)
        return ctx.fail("BEAD_BUS2_ARTWORK_NOT_ADMITTED", `证据 ${index + 1} 不是可读的 PNG（${error.code}）`);
      throw error;
    }
    const clear = transparentPixels(image);
    if (clear > 0)
      return ctx.fail(
        "BEAD_BUS2_ARTWORK_NOT_ADMITTED",
        `证据 ${index + 1} 有 ${clear} 个透明像素，像素化重绘要不透明的整张插画`,
      );
    images.push(image);
  }
  return images;
}

export const artPixelize = defineJob({
  type: `bead_bus2.${PIXELIZE.key}`,
  title: PIXELIZE.title,
  description:
    "复用已买的不透明插画证据，用保轮廓的像素化（轮廓扩张、对比度感知降采样、1 珠描边）重做成铺满的豆子网格；候选是证据 × 亚格平移，共用评估器评估、共用选择器挑选后落件。免费、同参数同种子同图",
  kind: "PRODUCTION",
  execution: "LEAF",
  product: "artwork",
  max_items: 16,
  errors: ["BEAD_BUS2_ARTWORK_NOT_ADMITTED"],
  params: Params,
  timeout_ms: 120_000,
  execute: async (ctx: GameContext<P>, p: P) => {
    const seed = p.seed ?? ctx.seed();
    const images = await readImages(ctx, p.evidence);
    return finishChain(ctx, PIXELIZE, p as P & ChainCommon, seed, pixelizeCandidates(images, p, seed));
  },
});
