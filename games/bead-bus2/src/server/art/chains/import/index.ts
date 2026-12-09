// 外部画作导入（B2-0005 §1「外部画作导入」、R23）：把一张外部原图（人工绘制、开放授权素材、竞品画作作校准用）走画作阶段
// 同一套规整——还原成预设尺寸的格子、映射到调色板、合并到颜色上限与同图色差——再过共用评估器的准入，落成来源为「外部
// 导入」的画作件。原图两种：
// - 一格一像素（宽高正好是预设尺寸）：逐像素取最近的调色板色，透明为空格；
// - 放大过的像素画（任意大小）：同 OpenAI 像素画的还原（按已知格数找格界、每格取众数）。
// 五个预设尺寸都可导入（17×18 留空，可有空格）。原图随参数传入（base64 PNG）：平台没有上传证据的接口，导入只在 CLI、
// 种子与调研脚本里用，原图小（≤ 512 KB）。免费、确定。
import { defineJob, type GameContext, z } from "@erp4/sdk";
import { decodePng, PngError, type RgbaImage } from "@erp4/sdk/png";
import { EMPTY_CELL, PALETTE } from "../../../../shared/palette.ts";
import type { Grid } from "../../image.ts";
import { mergeToN } from "../../merge.ts";
import { ART_SIZES, type ArtSize, artSizeByKey } from "../../sizes.ts";
import { type ChainCandidate, type ChainCommon, type ChainInfo, chainParams, finishChain } from "../kit.ts";
import { sceneLabels } from "../pixel-openai/pixel.ts";
import { restorePixelArt } from "../pixel-openai/pixel-art.ts";

export const IMPORT: ChainInfo = {
  key: "art_import",
  title: "外部导入",
  version: 2,
  source_kind: "imported",
};

/** 原图上限（PNG 字节）；base64 后约 700 KB，在接口的请求体上限之内。 */
export const IMPORT_PNG_MAX = 512 * 1024;
const BASE64_MAX = Math.ceil(IMPORT_PNG_MAX / 3) * 4;

const Params = chainParams(
  {
    image: z
      .string()
      .min(1)
      .max(BASE64_MAX)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/)
      .meta({ title: "原图", description: `PNG 的 base64（至多 ${IMPORT_PNG_MAX / 1024} KB）` }),
    title: z.string().min(1).max(40).meta({ title: "名称", description: "画作名" }),
    source: z.string().min(1).max(200).meta({ title: "来源与授权", description: "原图从哪来、能怎么用（写进报告）" }),
    colors: z
      .int()
      .min(2)
      .max(19)
      .optional()
      .meta({ title: "颜色上限", description: "合并到至多几色；不填取预设尺寸的上限" }),
  },
  { candidates: { min: 1, max: 1, default: 1 }, count: 1 },
  ART_SIZES.map((size) => size.key),
);
type P = z.output<typeof Params>;

/** 一格一像素的原图：逐像素取最近的调色板色（透明为空格）；保真分 = 合并后颜色没变的珠子占比。 */
function fromCells(image: RgbaImage, colors: number): { grid: Grid; fidelity: number } {
  const { labels } = sceneLabels(image);
  const rows = Array.from({ length: image.height }, (_, y) =>
    Array.from({ length: image.width }, (_, x) => {
      const label = labels[y * image.width + x] as number;
      return label < 0 ? EMPTY_CELL : (PALETTE[label] as (typeof PALETTE)[number]).key;
    }).join(""),
  );
  const merged = mergeToN({ width: image.width, height: image.height, rows }, colors);
  let [beads, kept] = [0, 0];
  for (const label of labels) {
    if (label < 0) continue;
    beads += 1;
    if (merged.recolor[label] === label) kept += 1;
  }
  return { grid: merged.grid, fidelity: beads === 0 ? 0 : kept / beads };
}

/** 原图 → 候选：宽高正好是预设尺寸按一格一像素读，否则按放大过的像素画还原。 */
export function importCandidate(image: RgbaImage, size: ArtSize, colors: number): ChainCandidate {
  if (image.width === size.width && image.height === size.height) {
    const { grid, fidelity } = fromCells(image, colors);
    return { grid, fidelity: Math.round(fidelity * 1000) / 1000, detail: "一格一像素，逐像素映射调色板" };
  }
  const { tidied, fidelity, box } = restorePixelArt(image, size, { colors });
  return {
    grid: tidied.grid,
    fidelity: Math.round(fidelity * 1000) / 1000,
    detail: `${image.width}×${image.height} 像素画按 ${size.width}×${size.height} 格还原（取景 ${box.w}×${box.h}@${box.x},${box.y}），合并 ${tidied.merged} 色`,
  };
}

export const artImport = defineJob({
  type: `bead_bus2.${IMPORT.key}`,
  title: "导入外部画作",
  description:
    "把一张外部原图（一格一像素或放大过的像素画）还原成预设尺寸的格子、映射到调色板、合并到颜色上限，过共用评估器的准入后落成来源为「外部导入」的画作；免费、同图同结果",
  kind: "PRODUCTION",
  execution: "LEAF",
  product: "artwork",
  max_items: 1,
  errors: ["BEAD_BUS2_ARTWORK_NOT_ADMITTED"],
  params: Params,
  timeout_ms: 60_000,
  execute: async (ctx: GameContext<P>, p: P) => {
    const seed = p.seed ?? ctx.seed();
    const size = artSizeByKey(p.size);
    let image: RgbaImage;
    try {
      image = decodePng(Uint8Array.from(Buffer.from(p.image, "base64")));
    } catch (error) {
      if (error instanceof PngError)
        return ctx.fail("BEAD_BUS2_ARTWORK_NOT_ADMITTED", `原图不是可读的 PNG（${error.code}）：${error.message}`);
      throw error;
    }
    const candidate = { ...importCandidate(image, size, p.colors ?? size.colors.max), title: p.title };
    // 评估器要至少一颗珠子才能量画面；整张透明的原图在这里就拒收。
    if (candidate.grid.rows.every((row) => row.replaceAll(EMPTY_CELL, "") === ""))
      return ctx.fail("BEAD_BUS2_ARTWORK_NOT_ADMITTED", "原图还原后没有一颗珠子（整张透明）");
    return finishChain(
      ctx,
      IMPORT,
      p as P & ChainCommon,
      seed,
      [candidate],
      [{ kind: "LIST", title: "来源与授权", entries: [p.source] }],
    );
  },
});
