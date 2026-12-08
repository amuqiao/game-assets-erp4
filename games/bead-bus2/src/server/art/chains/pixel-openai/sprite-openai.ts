// 角色链路「OpenAI 角色」（B2-0017 §2）：每张候选买一张透明底的单个 Q 版角色（主体按子种子从角色池抽，或手写），去背景
// 后量模型自带的格距（两轴共用，`cellPeriod`），按自带格数还原成网格——不缩放：缩到更少的格会把眼睛、描边这类一两格的
// 细节平均成杂色（实测直接还原到高 44 格与两段缩小都更差，见 B2-0017 §2）；裁到包围盒，合并到颜色上限；角色评估合格的
// 按挑选规则挑，落成角色件。付费。
import { defineJob, z } from "@erp4/sdk";
import { EMPTY_CELL } from "../../../../shared/palette.ts";
import type { Grid } from "../../image.ts";
import { assessSprite, SPRITE_SIDE_MAX, type SpriteKey, spriteAttributes } from "../../sprite.ts";
import { type ChainInfo, chainParams } from "../kit.ts";
import { type AssetKind, assetLanding } from "./asset.ts";
import { type Look, pixelLook } from "./look.ts";
import { PAID_SHAPE, type PaidChainSpec, type PaidCommon, runPaidChain } from "./orchestrate.ts";
import { cellPeriod, spriteLabels, tidy } from "./pixel.ts";
import { cellAgreement, edgeProfiles, restoreGrid } from "./restore.ts";

export const OPENAI_SPRITE_ASSET: ChainInfo = {
  key: "sprite_openai",
  title: "OpenAI 角色",
  version: 2,
  source_kind: "generated",
};

/** 角色件名称（主体原文）的长度上限。 */
export const SPRITE_TITLE_MAX = 200;

const { subject_en, quality } = PAID_SHAPE;
const Params = chainParams(
  {
    subject_en,
    quality,
    colors: z.int().min(4).max(16).default(12).meta({
      title: "颜色数",
      description: "还原后合并到至多几色（4–16，默认 12），也写进提示词；留出的颜色给合成时的背景",
    }),
  },
  { candidates: { min: 1, max: 4, default: 2 }, count: 1 },
  ["s38x52"],
);
type P = PaidCommon;

const pct = (v: number) => `${Math.round(v * 1000) / 10}%`;
const tail = (bans: readonly string[], first: string) => `${[first, ...bans.map((b) => `no ${b}`)].join(", ")}.`;

/** 角色：三分之四侧身、拿道具或做动作的 Q 版角色，花纹衣服、两三级明暗、闭合深描边，透明底；末尾接画面禁令。 */
export function spritePrompt(subject: string, colors: number, look: Look, bans: readonly string[]): string {
  return [
    `A single 16-bit retro video game pixel art sprite: a cute chibi character (subject: ${subject}) with a big head, seen in three-quarter view, turned to one side and holding a prop or doing something playful, wearing ${look.accessory}; alone on a fully transparent background.`,
    "About 40 pixels tall: every pixel is a large, crisp, equal-sized square block, aligned to one grid, upscaled with nearest-neighbor so the blocks stay sharp.",
    "A thick, dark, closed outline one pixel wide around the whole character and its main parts; a colorful outfit with stripes, spots or patches; two or three flat tones of shading on each part; pink blush and simple small dark eyes with one white highlight.",
    `Bold saturated flat colors, about ${Math.max(5, colors - 3)} colors: no gradients, no anti-aliasing, no blur, no soft shading.`,
    tail(bans, "No background, no ground, no shadow, no text, no frame, no watermark"),
  ].join(" ");
}

/** 裁到非空格的包围盒；返回裁掉的左、上格数（保真分对位用）。全空时为 null。 */
export function trimToContent(grid: Grid): { readonly grid: Grid; readonly left: number; readonly top: number } | null {
  const filled = (s: string) => s.replaceAll(EMPTY_CELL, "") !== "";
  const ys = grid.rows.flatMap((r, y) => (filled(r) ? [y] : []));
  if (ys.length === 0) return null;
  const xs = Array.from({ length: grid.width }, (_, x) => x).filter((x) => grid.rows.some((r) => r[x] !== EMPTY_CELL));
  const [top, bottom, left, right] = [
    ys[0] as number,
    ys[ys.length - 1] as number,
    xs[0] as number,
    xs[xs.length - 1] as number,
  ];
  const rows = grid.rows.slice(top, bottom + 1).map((r) => r.slice(left, right + 1));
  return { grid: { width: right - left + 1, height: rows.length, rows }, left, top };
}

/** 角色这种素材：读数列、评估与属性（B2-0017 §2、§4）。 */
const SPRITE: AssetKind<SpriteKey> = {
  title: "角色",
  titleMax: SPRITE_TITLE_MAX,
  columns: [
    { key: "height", label: "高（格）", percent: false },
    { key: "noise", label: "孤立像素率", percent: true },
    { key: "outline", label: "描边占比", percent: true },
    { key: "fidelity", label: "保真分", percent: true },
  ],
  assess: assessSprite,
  attributes: (title, _size, grid, fidelity) => spriteAttributes(title, grid, fidelity),
};

const spec: PaidChainSpec<P> = {
  chain: OPENAI_SPRITE_ASSET,
  landing: assetLanding(SPRITE, true),
  images: (subject, _size, params, bans, seed) => [
    { role: "sprite", prompt: spritePrompt(subject, params.colors, pixelLook(seed), bans), background: "transparent" },
  ],
  restore(images, _size, params) {
    const image = images.sprite;
    if (image === undefined) throw new Error("restore needs the sprite image");
    const found = spriteLabels(image);
    if (!found.ok) return found;
    const edges = edgeProfiles(image, found.box);
    const period = cellPeriod(edges.x, edges.y);
    if (period === null) return { ok: false, problem: "量不出格距：原图不像像素画" };
    const [cols, rows] = [Math.max(1, Math.round(found.box.w / period)), Math.max(1, Math.round(found.box.h / period))];
    if (cols > SPRITE_SIDE_MAX || rows > SPRITE_SIDE_MAX)
      return { ok: false, problem: `模型自带 ${cols}×${rows} 格，每边至多 ${SPRITE_SIDE_MAX} 格` };
    const restored = restoreGrid(image, found.labels, found.box, cols, rows);
    const tidied = tidy(restored.grid, params.colors);
    const trimmed = trimToContent(tidied.grid);
    if (trimmed === null) return { ok: false, problem: "还原后角色没有一格" };
    const fidelity = cellAgreement(restored, trimmed.grid, tidied.recolor, -trimmed.left, -trimmed.top);
    const { width, height } = trimmed.grid;
    return {
      ok: true,
      candidate: {
        grid: trimmed.grid,
        fidelity: Math.round(fidelity * 1000) / 1000,
        detail: `自带格距 ${period.toFixed(1)} 像素，${width}×${height} 格，格内杂色 ${pct(restored.impurity)}，合并 ${tidied.merged} 色`,
      },
      notes: {
        background: found.background,
        share: pct(found.share),
        period: Math.round(period * 10) / 10,
        cells: `${width}×${height}`,
        impurity: pct(restored.impurity),
        merged: tidied.merged,
      },
    };
  },
  noteColumns: [
    { key: "background", label: "原图背景" },
    { key: "share", label: "角色占比" },
    { key: "period", label: "自带格距（像素）" },
    { key: "cells", label: "格数" },
    { key: "impurity", label: "格内杂色率" },
    { key: "merged", label: "合并色数" },
  ],
};

export const spriteOpenai = defineJob({
  type: `bead_bus2.${OPENAI_SPRITE_ASSET.key}`,
  title: OPENAI_SPRITE_ASSET.title,
  description:
    "每张候选买一张透明底的单个 Q 版角色（主体按种子从角色池抽，或手写），按模型自带的格数还原成网格（不缩放）并合并到颜色数；角色评估（高、孤立像素、描边、保真）合格的按挑选规则挑，落成角色件。付费（每张候选一张 low 图约 0.006 USD）",
  kind: "PRODUCTION",
  execution: "ORCHESTRATED",
  product: "sprite",
  max_items: 4,
  child_types: ["images.generate"],
  paid: true,
  errors: ["BEAD_BUS2_NO_CANDIDATE", "BEAD_BUS2_ASSET_NOT_ADMITTED"],
  params: Params,
  steps: [
    { key: "draw", title: "定主体与提示词" },
    { key: "restore", title: "还原" },
  ],
  timeout_ms: 600_000,
  run: (ctx, params) => runPaidChain(ctx, params as P, spec),
});
