// 像素画链路「OpenAI 像素画」（B2-0016 §7）：提示词要 gpt-image 出整张 16-bit 风格像素画（可爱大主体、深色闭合描边、
// 饱和色、忙碌背景、铺满），再按已知格数还原成预设尺寸的网格（`restore.ts`），合并到颜色上限。付费。
import { defineJob } from "@erp4/sdk";
import type { RgbaImage } from "@erp4/sdk/png";
import type { ArtSize } from "../../sizes.ts";
import { type ChainInfo, chainParams } from "../kit.ts";
import { PAID_SHAPE, type PaidChainSpec, type PaidCommon, runPaidChain } from "./orchestrate.ts";
import { drawnCells, sceneLabels, tidy } from "./pixel.ts";
import { aspectCrop, cellAgreement, restoreGrid, trimBorders } from "./restore.ts";

export const PIXEL_OPENAI: ChainInfo = {
  key: "art_pixel_openai",
  title: "OpenAI 像素画",
  version: 1,
  source_kind: "generated",
};

const Params = chainParams(PAID_SHAPE, { candidates: { min: 1, max: 4, default: 2 }, count: 1 });
type P = PaidCommon;

const pct = (v: number) => `${Math.round(v * 1000) / 10}%`;

/** 提示词：16-bit 像素画、格数、大主体、闭合深色描边、饱和平涂、忙碌铺满的背景；末尾接生效的画面禁令。 */
export function pixelArtPrompt(subject: string, size: ArtSize, colors: number, bans: readonly string[]): string {
  return [
    `16-bit retro video game pixel art of ${subject}, cute chibi style, one big subject filling most of the picture.`,
    `Exactly ${size.width} pixels wide and ${size.height} pixels tall: every pixel is a large, crisp, equal-sized square block, aligned to one grid, upscaled with nearest-neighbor so the blocks stay sharp.`,
    "Every shape has a thick, dark, closed outline one pixel wide.",
    `Bold saturated flat colors, about ${colors} colors in total: no gradients, no anti-aliasing, no blur, no soft shading.`,
    "A busy, cheerful decorative background filling the whole canvas edge to edge: confetti, stripes, little stars and polka dots; no empty space.",
    `${["No text, no letters, no frame, no border, no watermark", ...bans.map((b) => `no ${b}`)].join(", ")}.`,
  ].join(" ");
}

export function restorePixelArt(image: RgbaImage, size: ArtSize, params: Pick<P, "colors">) {
  const labels = sceneLabels(image);
  const box = aspectCrop(trimBorders(image), size.width, size.height);
  const restored = restoreGrid(image, labels, box, size.width, size.height);
  const tidied = tidy(restored.grid, params.colors);
  const fidelity = cellAgreement(restored, tidied.grid, tidied.recolor);
  const drawn = drawnCells(restored.edges.x);
  return { restored, tidied, fidelity, box, drawn };
}

const spec: PaidChainSpec<P> = {
  chain: PIXEL_OPENAI,
  background: "opaque",
  prompt: (subject, size, params, bans) => pixelArtPrompt(subject, size, params.colors, bans),
  restore(image, size, params) {
    const { restored, tidied, fidelity, box, drawn } = restorePixelArt(image, size, params);
    return {
      ok: true,
      candidate: {
        grid: tidied.grid,
        fidelity: Math.round(fidelity * 1000) / 1000,
        detail: `还原 ${size.title}，格内杂色 ${pct(restored.impurity)}，合并 ${tidied.merged} 色`,
      },
      notes: {
        frame: `${box.w}×${box.h}@${box.x},${box.y}`,
        drawn: drawn === null ? "—" : drawn,
        capture: `${pct(restored.x.capture)} / ${pct(restored.y.capture)}`,
        regular: `${pct(restored.x.regular_capture)} / ${pct(restored.y.regular_capture)}`,
        impurity: pct(restored.impurity),
        mixed: pct(restored.mixed_share),
        merged: tidied.merged,
      },
    };
  },
  noteColumns: [
    { key: "frame", label: "取景（像素）" },
    { key: "drawn", label: "模型画的列数（估）" },
    { key: "capture", label: "格界命中边能量 横/纵" },
    { key: "regular", label: "等距格界命中 横/纵" },
    { key: "impurity", label: "格内杂色率" },
    { key: "mixed", label: "杂色格占比" },
    { key: "merged", label: "合并色数" },
  ],
};

export const artPixelOpenai = defineJob({
  type: `bead_bus2.${PIXEL_OPENAI.key}`,
  title: PIXEL_OPENAI.title,
  description:
    "提示词要 gpt-image 出整张 16-bit 像素画（可爱大主体、深色闭合描边、饱和平涂、忙碌铺满的背景），每个候选买一张（默认 2）；按已知格数拟合格线（边能量投影 + 动态规划）还原成预设尺寸的网格，合并到颜色上限；共用评估器评估、共用选择器挑选后落件。付费",
  kind: "PRODUCTION",
  execution: "ORCHESTRATED",
  product: "artwork",
  max_items: 4,
  child_types: ["images.generate"],
  paid: true,
  errors: ["BEAD_BUS2_NO_CANDIDATE", "BEAD_BUS2_ARTWORK_NOT_ADMITTED"],
  params: Params,
  steps: [
    { key: "draw", title: "定主体与提示词" },
    { key: "restore", title: "还原成网格" },
  ],
  timeout_ms: 600_000,
  run: (ctx, params) => runPaidChain(ctx, params as P, spec),
});
