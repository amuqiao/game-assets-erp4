// 外部画作导入（B2-0005 §1「外部画作导入」、R23）：把一张外部原图（人工绘制、开放授权素材、竞品画作作校准用）走画作阶段
// 同一套规整——还原成预设尺寸的格子、映射到调色板、合并到颜色上限与同图色差——再过共用评估器的准入，落成来源为「外部
// 导入」的画作件。标准网格只做逐格验收。其他原图分三种：
// - 一格一像素（宽高正好是预设尺寸）：逐像素取最近的调色板色，透明为空格；
// - 放大过的像素画（任意大小）：同 OpenAI 像素画的还原（按已知格数找格界、每格取众数）；
// - 插画或照片（`kind = illustration`，须不透明）：保轮廓的像素化（`pixelize.ts`：PixelOE 轮廓扩张 + 对比度感知降采样，
//   叠回 1 珠描边），居中取景。
// 五个预设尺寸都可导入（17×18 留空，可有空格）。工作台和 CLI 通过同一参数传入 base64 PNG（≤ 512 KB）。免费、确定。

import { choice, defineJob, type GameContext, z } from "@erp4/sdk";
import { decodePng, PngError, type RgbaImage } from "@erp4/sdk/png";
import { EMPTY_CELL, PALETTE } from "../../../../shared/core/palette.ts";
import { JOB_NAMESPACE } from "../../../../shared/game.ts";
import { creativeRef } from "../../../card/params.ts";
import { readArtworkPng } from "../../artwork-file.ts";
import { centerFrame, type Grid, transparentPixels } from "../../image.ts";
import { mergeToN } from "../../merge.ts";
import { pixelize } from "../../pixelize.ts";
import { step } from "../../report-parts.ts";
import { ART_CRAFT_SIZES, ART_SIZES, type ArtSize, IMPORT_COMPOSITION, resolveArtSize } from "../../sizes.ts";
import { type ChainCandidate, type ChainInfo, finishSingle, singleParams } from "../kit.ts";
import { sceneLabels } from "../pixel-openai/pixel.ts";
import { restorePixelArt } from "../pixel-openai/pixel-art.ts";

export const IMPORT: ChainInfo = {
  key: "art_import",
  title: "导入外部画作",
  version: 7,
  source_kind: "imported",
};

/** 原图上限（PNG 字节）；base64 后约 700 KB，在接口的请求体上限之内。 */
export const IMPORT_PNG_MAX = 512 * 1024;
const BASE64_MAX = Math.ceil(IMPORT_PNG_MAX / 3) * 4;

const KINDS = {
  native: "标准网格：保留原格和调色板，不缩放或合色",
  pixel_art: "像素画：一格一像素或放大过的像素画，按格还原",
  illustration: "插画或照片：保轮廓的像素化（不透明）",
} as const;

/** 插画像素化的做法与参数（`pixelize.ts`）：轮廓扩张后降采样作颜色层，叠回 1 珠描边。 */
const ILLUSTRATION = { method: "hybrid", patch: 8, thickness: 2, line_lightness: 35, line_share: 0.15 } as const;

const Params = singleParams(
  {
    usage: choice({ candidate: "待审核画作", reference: "竞品参考（仅供对照）" }).default("candidate").meta({
      title: "导入用途",
      description: "竞品参考仅用于校准和对照，导入后不能采用或出关。",
    }),
    creative_card: creativeRef,
    composition: choice(IMPORT_COMPOSITION)
      .default("PRESET")
      .meta({ title: "构图", description: "像素画可选留空或铺满。插画和照片的原图必须不透明。" }),
    image: z
      .string()
      .min(1)
      .max(BASE64_MAX)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/)
      .meta({
        title: "原图",
        description: `选择 PNG 图片（至多 ${IMPORT_PNG_MAX / 1024} KB）`,
        contentEncoding: "base64",
        contentMediaType: "image/png",
      }),
    kind: choice(KINDS)
      .default("pixel_art")
      .meta({ title: "原图类型", description: "标准网格只验收原格，像素画按格还原，插画或照片保留轮廓缩成格子" }),
    title: z.string().min(1).max(40).meta({ title: "名称", description: "画作名" }),
    source: z.string().min(1).max(30000).meta({ title: "来源与授权", description: "原图从哪来、能怎么用（写进报告）" }),
    colors: z
      .int()
      .min(Math.min(...ART_SIZES.map((s) => s.colors.min)))
      .max(Math.max(...ART_SIZES.map((s) => s.colors.max)))
      .optional()
      .meta({ title: "颜色上限", description: "合并到至多几色；不填取预设尺寸的上限" }),
  },
  ART_CRAFT_SIZES.art_import,
).superRefine((params, ctx) => {
  const size = resolveArtSize(params.size, params.composition);
  if (params.kind === "native" && params.colors !== undefined)
    ctx.addIssue({ code: "custom", path: ["colors"], message: "标准网格不进行合色，请留空颜色上限" });
  if (params.colors !== undefined && (params.colors < size.colors.min || params.colors > size.colors.max))
    ctx.addIssue({
      code: "custom",
      path: ["colors"],
      message: `颜色上限须在 ${size.title} 的 ${size.colors.min}–${size.colors.max} 色范围内`,
    });
});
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

/** 插画原图 → 候选：居中取景、保轮廓的像素化；有透明像素是原图不合格（返回问题）。 */
export function illustrationCandidate(image: RgbaImage, size: ArtSize, colors: number): ChainCandidate | string {
  const clear = transparentPixels(image);
  if (clear > 0) return `插画原图有 ${clear} 个透明像素，像素化要不透明的整张图`;
  const frame = centerFrame(image.width, image.height, size.width, size.height);
  const out = pixelize(image, frame, size.width, size.height, { ...ILLUSTRATION, colors });
  return {
    grid: out.grid,
    fidelity: Math.round(out.fidelity * 1000) / 1000,
    detail: `${image.width}×${image.height} 插画像素化到 ${size.width}×${size.height}（${ILLUSTRATION.method}），描边 ${out.outline_cells} 格`,
  };
}

/** 整数倍最近邻导出有确定的格界。逐块核验，避免裁掉透明留白或纯色天际线。 */
function exactCells(image: RgbaImage, size: ArtSize): RgbaImage | null {
  const { width, height } = size;
  const sx = image.width / width,
    sy = image.height / height;
  if (!Number.isInteger(sx) || !Number.isInteger(sy)) return null;
  if (sx === 1 && sy === 1) return image;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < image.height; y++)
    for (let x = 0; x < image.width; x++) {
      const cell = (Math.floor(y / sy) * width + Math.floor(x / sx)) * 4;
      const pixel = (y * image.width + x) * 4;
      if (y % sy === 0 && x % sx === 0) data.set(image.data.subarray(pixel, pixel + 4), cell);
      else for (let c = 0; c < 4; c++) if (data[cell + c] !== image.data[pixel + c]) return null;
    }
  return { width, height, data };
}

/** 像素画原图 → 候选：宽高正好是预设尺寸按一格一像素读，否则按放大过的像素画还原。 */
export function importCandidate(image: RgbaImage, size: ArtSize, colors: number): ChainCandidate {
  const cells = exactCells(image, size);
  if (cells) {
    const { grid, fidelity } = fromCells(cells, colors);
    return {
      grid,
      fidelity: Math.round(fidelity * 1000) / 1000,
      detail:
        cells === image
          ? "一格一像素，逐像素映射调色板"
          : `整数倍像素画，按 ${image.width / cells.width}×${image.height / cells.height} 像素原块取色，保留画幅`,
    };
  }
  const { tidied, fidelity, box } = restorePixelArt(image, size, { colors });
  return {
    grid: tidied.grid,
    fidelity: Math.round(fidelity * 1000) / 1000,
    detail: `${image.width}×${image.height} 像素画按 ${size.width}×${size.height} 格还原（取景 ${box.w}×${box.h}@${box.x},${box.y}），合并 ${tidied.merged} 色`,
  };
}

function readImport(bytes: Uint8Array, size: ArtSize, kind: P["kind"], colors: number): ChainCandidate | string {
  if (bytes.length > IMPORT_PNG_MAX) return "原图超过 512 KB";
  if (kind === "native") {
    const read = readArtworkPng(bytes);
    if ("problems" in read) return read.problems.join("；");
    if (read.grid.width !== size.width || read.grid.height !== size.height) return `标准网格尺寸必须为 ${size.title}`;
    return { grid: read.grid, fidelity: null, detail: "保留逐格原始颜色，按当前规则重新验收", exact: true };
  }
  let image: RgbaImage;
  try {
    image = decodePng(bytes);
  } catch (error) {
    if (error instanceof PngError) return `原图不是可读的 PNG（${error.code}）：${error.message}`;
    throw error;
  }
  return kind === "illustration" ? illustrationCandidate(image, size, colors) : importCandidate(image, size, colors);
}

export const artImport = defineJob({
  type: `${JOB_NAMESPACE}.${IMPORT.key}`,
  title: IMPORT.title,
  description: "上传像素画、插画或照片，转换为关卡画作，并记录来源与授权。",
  kind: "PRODUCTION",
  execution: "LEAF",
  product: "artwork",
  inputs: ["creative_card"],
  max_items: 1,
  errors: ["PIXEL_BUS_ARTWORK_NOT_ADMITTED"],
  params: Params,
  timeout_ms: 60_000,
  execute: async (ctx: GameContext<P>, p: P) => {
    const seed = p.seed ?? ctx.seed();
    const size = resolveArtSize(p.size, p.composition);
    const bytes = Uint8Array.from(Buffer.from(p.image, "base64"));
    const made = readImport(bytes, size, p.kind, p.colors ?? size.colors.max);
    if (typeof made === "string") return ctx.fail("PIXEL_BUS_ARTWORK_NOT_ADMITTED", made);
    const candidate = {
      ...made,
      title: p.title,
      ...(p.usage === "reference" ? { reference_only: true as const } : {}),
    };
    // 评估器要至少一颗珠子才能量画面；整张透明的原图在这里就拒收。
    if (candidate.grid.rows.every((row) => row.replaceAll(EMPTY_CELL, "") === ""))
      return ctx.fail("PIXEL_BUS_ARTWORK_NOT_ADMITTED", "原图还原后没有一颗珠子（整张透明）");
    return finishSingle(ctx, IMPORT, p, seed, candidate, {
      before: [
        step(
          "导入",
          `${p.usage === "reference" ? "竞品参考，仅供对照" : "待审核画作"}；${KINDS[p.kind].split("：")[0]}；${candidate.detail}`,
          [{ kind: "LIST", title: "来源与授权", entries: p.source.split("\n") }],
        ),
      ],
    });
  },
});
