// 背景链路「OpenAI 背景」（B2-0017 §3）：每张候选买一张无角色的整幅背景（场景与配色按子种子从 `pixel-look.json` 抽），
// 按已知格数还原成预设尺寸的网格（同 OpenAI 像素画），合并到颜色数；背景评估（`backdrop.ts`）合格的按挑选规则挑，落成
// 背景件。提示词：色相多、明度近、无花纹、无黑、物件不描边、一切至少 3 格宽——背景要退到主体后面（高反差的花纹会和
// 主体抢）。首版只出 38×52。付费。
import { defineJob } from "@erp4/sdk";
import { assessBackdrop, type BackdropKey, backdropAttributes } from "../../backdrop.ts";
import type { ArtSize } from "../../sizes.ts";
import { type ChainInfo, chainParams } from "../kit.ts";
import { type AssetKind, assetLanding } from "./asset.ts";
import { type Look, pixelLook } from "./look.ts";
import { PAID_SHAPE, type PaidChainSpec, type PaidCommon, runPaidChain } from "./orchestrate.ts";
import { restorePixelArt } from "./pixel-art.ts";

export const OPENAI_BACKDROP: ChainInfo = {
  key: "backdrop_openai",
  title: "OpenAI 背景",
  version: 1,
  source_kind: "generated",
};

/** 背景件名称（场景原文）的长度上限。 */
export const BACKDROP_TITLE_MAX = 100;

const { colors, quality } = PAID_SHAPE;
const Params = chainParams({ colors, quality }, { candidates: { min: 1, max: 4, default: 2 }, count: 1 }, ["s38x52"]);
type P = PaidCommon;

const tail = (bans: readonly string[], first: string) => `${[first, ...bans.map((b) => `no ${b}`)].join(", ")}.`;

/**
 * 背景提示词：按子种子抽的场景，没有角色；色相多、明度近——许多中等柔和色块与宽色带（5–7 种鲜艳色相，相邻区域明度
 * 接近），无花纹、无黑、物件不描边，一切至少 3 格宽。
 */
export function backdropPrompt(size: ArtSize, colors: number, look: Look, bans: readonly string[]): string {
  return [
    `Very low-resolution pixel art background for a bead puzzle game: ${look.scene}, with no characters, no people and no animals. It is a backdrop behind a character: colorful, but it never competes with the character.`,
    `The whole picture is only ${size.width} pixels wide and ${size.height} pixels tall: every pixel is a large, crisp, equal-sized square block on one grid, upscaled with nearest-neighbor. Because the picture is so small, every shape and band is at least 3 pixels wide.`,
    "The scene is broken into many medium-sized soft shapes and wide color bands (each about 4 to 10 pixels across) in five to seven different bright hues such as pink, cyan, yellow, lilac, mint and orange; neighboring areas differ in hue but are close in brightness, so the background reads as a colorful mosaic with low contrast. Objects are simple shapes without dark outlines; no black, no very dark colors, no stripes, no checks, no zigzags, no thin lines, no single scattered pixels.",
    `The main colors are ${look.scheme} plus the other bright hues, about ${colors} colors in total: no anti-aliasing, no blur, no dithering.`,
    tail(bans, "No text, no letters, no frame, no border, no watermark"),
  ].join(" ");
}

const pct = (v: number) => `${Math.round(v * 1000) / 10}%`;

/** 背景这种素材：读数列、评估与属性（B2-0017 §3、§4）。 */
const BACKDROP: AssetKind<BackdropKey> = {
  title: "背景",
  titleMax: BACKDROP_TITLE_MAX,
  columns: [
    { key: "hard_edges", label: "硬边占比", percent: true },
    { key: "mean_region", label: "平均区域面积", percent: false },
    { key: "noise", label: "孤立像素率", percent: true },
    { key: "fidelity", label: "保真分", percent: true },
  ],
  assess: assessBackdrop,
  attributes: backdropAttributes,
};

const spec: PaidChainSpec<P> = {
  chain: OPENAI_BACKDROP,
  landing: assetLanding(BACKDROP, false),
  images: (_subject, size, params, bans, seed) => [
    { role: "backdrop", prompt: backdropPrompt(size, params.colors, pixelLook(seed), bans), background: "opaque" },
  ],
  restore(images, size, params, seed) {
    const image = images.backdrop;
    if (image === undefined) throw new Error("restore needs the backdrop image");
    const look = pixelLook(seed);
    const r = restorePixelArt(image, size, params);
    return {
      ok: true,
      candidate: {
        grid: r.tidied.grid,
        fidelity: Math.round(r.fidelity * 1000) / 1000,
        detail: `格内杂色 ${pct(r.restored.impurity)}，合并 ${r.tidied.merged} 色`,
        title: look.scene,
      },
      notes: {
        scene: look.scene,
        scheme: look.scheme,
        impurity: pct(r.restored.impurity),
        drawn: r.drawn === null ? "—" : r.drawn,
        merged: r.tidied.merged,
      },
    };
  },
  noteColumns: [
    { key: "scene", label: "场景" },
    { key: "scheme", label: "配色" },
    { key: "impurity", label: "格内杂色率" },
    { key: "drawn", label: "模型画的列数（估）" },
    { key: "merged", label: "合并色数" },
  ],
};

export const backdropOpenai = defineJob({
  type: `bead_bus2.${OPENAI_BACKDROP.key}`,
  title: OPENAI_BACKDROP.title,
  description:
    "每张候选买一张无角色的整幅背景（场景与配色按种子抽，色相多、明度近的拼色），按已知格数还原成 38×52 网格并合并到颜色数；背景评估（硬边、区域、杂点、保真）合格的按挑选规则挑，落成背景件。付费（每张候选一张 low 图约 0.006 USD）",
  kind: "PRODUCTION",
  execution: "ORCHESTRATED",
  product: "backdrop",
  max_items: 4,
  child_types: ["images.generate"],
  paid: true,
  errors: ["BEAD_BUS2_NO_CANDIDATE", "BEAD_BUS2_ASSET_NOT_ADMITTED"],
  params: Params,
  steps: [
    { key: "draw", title: "定提示词" },
    { key: "restore", title: "还原" },
  ],
  timeout_ms: 600_000,
  run: (ctx, params) => runPaidChain(ctx, params as P, spec),
});
