// 像素画链路「OpenAI 像素画」（B2-0016 §7）：提示词按竞品画风要 gpt-image 出整张超低分辨率像素画（侧身拿道具的 Q 版
// 大角色、深色描边、两三级明暗、按种子抽场景的霓虹撞色背景、铺满），再按已知格数还原成预设尺寸的网格（`restore.ts`），
// 合并到颜色上限。场景、配饰、配色的抽签池在 `data/pixel-look.json`（`look.ts`）。付费。
import { defineJob } from "@erp4/sdk";
import type { RgbaImage } from "@erp4/sdk/png";
import type { ArtSize } from "../../sizes.ts";
import { type ChainInfo, chainParams } from "../kit.ts";
import { pixelLook } from "./look.ts";
import { PAID_SHAPE, type PaidChainSpec, type PaidCommon, runPaidChain } from "./orchestrate.ts";
import { drawnCells, sceneLabels, tidy } from "./pixel.ts";
import { aspectCrop, cellAgreement, restoreGrid, trimBorders } from "./restore.ts";

export const PIXEL_OPENAI: ChainInfo = {
  key: "art_pixel_openai",
  title: "OpenAI 像素画",
  version: 10,
  source_kind: "generated",
};

const Params = chainParams(PAID_SHAPE, { candidates: { min: 1, max: 6, default: 2 }, count: 1 });
type P = PaidCommon;

const pct = (v: number) => `${Math.round(v * 1000) / 10}%`;

/**
 * 提示词（版本 9，按竞品 38×52 画风）：超低分辨率，细节 2–3 格宽（模型总比要求画得细；只说「至少 2 格」又会画成大片
 * 平涂）；主体是侧身、拿道具或在做动作的 Q 版角色，占画面六成左右、被画边裁掉一部分（竞品左右镜像率中位 0.25），穿带
 * 花纹的衣服、戴配饰（竞品区域中位 7.5 珠，角色身上也分很多块）；深色描边、两三级平涂明暗、粉腮红、简单小眼；背景是
 * 按种子抽的场景，只画 2–4 件大物件、空隙填几条宽色带，颜色不写实的霓虹撞色（写「天空、草地」模型就画蓝天绿草，色彩
 * 度掉到 110，竞品中位 161；写「色带、面板」就画抽象矩形拼块；写「满是物件」又堆满小物件，孤立像素率翻倍）；末尾接
 * 生效的画面禁令。背景物件也要求同色深浅两级与简单花纹：只写「撞色」时相邻全是霓虹硬撞，边界平均色差中位 56（竞品 47）、
 * 区域偏大（10 珠，竞品 7.5）。主体写成「主体：…」，童话标题也通顺。
 */
export function pixelArtPrompt(
  subject: string,
  size: ArtSize,
  colors: number,
  bans: readonly string[],
  look: { readonly scene: string; readonly accessory: string; readonly scheme: string },
): string {
  return [
    `Very low-resolution pixel art for a bead puzzle game, a cute chibi character (subject: ${subject}) with a big head, seen in three-quarter view, turned to one side and holding a prop or doing something playful.`,
    `The whole picture is only ${size.width} pixels wide and ${size.height} pixels tall: every pixel is a large, crisp, equal-sized square block on one grid, upscaled with nearest-neighbor. Details are 2 or 3 pixels wide, with only a few single-pixel highlights.`,
    `The character fills about 60% of the picture, placed off-center and cropped by one picture edge. It wears a colorful outfit with stripes, spots or patches and ${look.accessory}.`,
    "The character has a dark one-pixel outline, two or three flat tones of shading on each part, pink blush on the cheeks and simple small dark eyes with one white highlight.",
    `The background is ${look.scene}: only two to four big, simple objects, each at least 8 pixels wide, in bold, saturated, unrealistic colors, each object shaded with a lighter and a darker tone of its own color and decorated with a simple pattern such as stripes or dots; the gaps between them are filled with a few broad color bands; no plain sky, no plain grass, no abstract rectangles, no small scattered objects, no confetti.`,
    `The main colors of the whole picture are ${look.scheme}; the character keeps its own natural colors.`,
    `Bold saturated flat colors, about ${colors} colors in total: no gradients, no anti-aliasing, no blur, no dithering.`,
    `${["No text, no letters, no frame, no border, no watermark", ...bans.map((b) => `no ${b}`)].join(", ")}.`,
  ].join(" ");
}

export function restorePixelArt(image: RgbaImage, size: ArtSize, params: { readonly colors: number }) {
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
  images: (subject, size, params, bans, seed) => [
    {
      role: "picture",
      prompt: pixelArtPrompt(subject, size, params.colors, bans, pixelLook(seed)),
      background: "opaque",
    },
  ],
  restore(images, size, params) {
    const { restored, tidied, fidelity, box, drawn } = restorePixelArt(images.picture as RgbaImage, size, params);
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
    "提示词按竞品画风要 gpt-image 出整张像素画（侧身拿道具的 Q 版大角色、深色描边、两三级明暗、按种子抽场景的霓虹撞色背景），每个候选买一张（默认 2，至多 6）；按已知格数拟合格线（边能量投影 + 动态规划）还原成预设尺寸的网格，合并到颜色上限；共用评估器评估、共用选择器挑选后落件。付费",
  kind: "PRODUCTION",
  execution: "ORCHESTRATED",
  product: "artwork",
  max_items: 6,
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
