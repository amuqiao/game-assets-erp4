// 只处理单张已解码原画，不读取文件、调用供应商或提交 Job。实验与生产共用取色和拒收条件。
import type { RgbaImage } from "@erp4/sdk/png";
import { EMPTY_CELL, PALETTE } from "../../shared/core/palette.ts";
import { readArtworkImage } from "./artwork-file.ts";
import type { ChainCandidate } from "./candidate.ts";
import { gridNotes, restoredDetail, restoreOnGrid } from "./chains/pixel-openai/grid.ts";
import { sceneLabels, spriteLabels, tidy } from "./chains/pixel-openai/pixel.ts";
import { aspectCrop, cellAgreement, restoreGrid, trimBorders } from "./chains/pixel-openai/restore.ts";
import { centerFrame, type Grid, transparentPixels } from "./image.ts";
import { mergeToN } from "./merge.ts";
import { pixelize } from "./pixelize.ts";
import type { ArtSize } from "./sizes.ts";

export const PROCESSORS = ["native", "pixel_art", "illustration", "erp4"] as const;
export type Processor = (typeof PROCESSORS)[number];
export type RestoreOutcome =
  | { readonly ok: true; readonly candidate: ChainCandidate; readonly notes: Readonly<Record<string, string | number>> }
  | { readonly ok: false; readonly problem: string; readonly wrongSize?: true };

function native(image: RgbaImage): ChainCandidate | string {
  const read = readArtworkImage(image);
  if ("problems" in read) return read.problems.join("；");
  return { grid: read.grid, fidelity: null, detail: "保留逐格原始颜色，按当前规则重新验收", exact: true };
}

/** 原格只验收，原生像素图按格映射，插画按轮廓缩小，放大生成稿按格距检测。 */
export function processArtwork(kind: Processor, image: RgbaImage, size: ArtSize, colors: number): RestoreOutcome {
  if (kind === "erp4") {
    const r = restoreWholeImage(image, size, colors);
    if (!r.ok) return r;
    return {
      ok: true,
      candidate: { grid: r.grid, fidelity: r.fidelity, detail: restoredDetail(r, size) },
      notes: gridNotes(r),
    };
  }
  const converters = { native, pixel_art: importCandidate, illustration: illustrationCandidate };
  const candidate = converters[kind](image, size, colors);
  if (typeof candidate === "string") return { ok: false, problem: candidate };
  if (candidate.grid.width !== size.width || candidate.grid.height !== size.height)
    return { ok: false, problem: `标准网格尺寸必须为 ${size.title}`, wrongSize: true };
  return { ok: true, candidate, notes: {} };
}

/** 插画像素化的做法与参数（`pixelize.ts`）：轮廓扩张后降采样作颜色层，叠回 1 珠描边。 */
const ILLUSTRATION = { method: "hybrid", patch: 8, thickness: 2, line_lightness: 35, line_share: 0.15 } as const;

/** 按已知格数把整张图还原成预设尺寸（导入放大的像素画用：格数已知、不量格距），合并到颜色上限。 */
function restorePixelArt(image: RgbaImage, size: ArtSize, params: { readonly colors: number }) {
  const labels = sceneLabels(image);
  const box = aspectCrop(trimBorders(image), size.width, size.height);
  const restored = restoreGrid(image, labels, box, size.width, size.height);
  const tidied = tidy(restored.grid, params.colors);
  const fidelity = cellAgreement(restored, tidied.grid, tidied.recolor);
  return { restored, tidied, fidelity, box };
}

/** 正式生产和离线回放共享取景、测距、规整与拒收规则。 */
function restoreWholeImage(image: RgbaImage, size: ArtSize, colors: number) {
  const subject = size.composition === "SUBJECT" ? spriteLabels(image) : null;
  if (subject && !subject.ok) return subject;
  const frame = aspectCrop(
    subject ? { x: 0, y: 0, w: image.width, h: image.height } : trimBorders(image),
    size.width,
    size.height,
  );
  return restoreOnGrid(
    image,
    subject ? subject.labels : sceneLabels(image),
    frame,
    subject ? subject.box : frame,
    size,
    colors,
    "whole",
  );
}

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
function illustrationCandidate(image: RgbaImage, size: ArtSize, colors: number): ChainCandidate | string {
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
function importCandidate(image: RgbaImage, size: ArtSize, colors: number): ChainCandidate {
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
