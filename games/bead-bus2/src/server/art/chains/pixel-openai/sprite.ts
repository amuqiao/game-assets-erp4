// 像素画链路「OpenAI 角色 + 背景合成」（B2-0016 §7）：每张候选买两张图——透明底的单个 Q 版角色、无角色的整幅背景——
// 分别还原成网格，角色放大到约占画面 85%、偏左或偏右贴底并被画边裁掉一截，外缘补一圈深色描边，合并到颜色上限。
// 主体与背景分开画，主体清楚由结构保证：整张提示词里背景一热闹就抢主体、一安静区域又过大（RS-30 的取舍）。
// 背景色相多、明度近、不画花纹与黑，退到主体后面；「一切至少 3 格宽」：模型画得比 38 列细时，细节还原后会变成杂点。场景、配饰、配色按子种子抽（`look.ts`）。
import { defineJob, z } from "@erp4/sdk";
import type { RgbaImage } from "@erp4/sdk/png";
import { EMPTY_CELL } from "../../../../shared/palette.ts";
import { SplitMix64 } from "../../../../shared/random.ts";
import type { Grid } from "../../image.ts";
import { lightness } from "../../process/index.ts";
import type { ArtSize } from "../../sizes.ts";
import { type ChainInfo, chainParams } from "../kit.ts";
import { type Look, pixelLook } from "./look.ts";
import { type ImageParams, PAID_SHAPE, type PaidChainSpec, type PaidCommon, runPaidChain } from "./orchestrate.ts";
import { DARK_LIGHTNESS, spriteLabels, tidy } from "./pixel.ts";
import { restorePixelArt } from "./pixel-art.ts";
import { cellAgreement, type Restored, restoreGrid } from "./restore.ts";

export const OPENAI_SPRITE: ChainInfo = {
  key: "art_openai_sprite",
  title: "OpenAI 角色 + 背景合成",
  version: 4,
  source_kind: "generated",
};

/** 描边色：调色板的黑。 */
export const OUTLINE_KEY = "a";
/** 角色贴边时越出画边的比例（宽）与压出底边的比例（高）。 */
const CROP_SIDE = 0.15;
const CROP_BOTTOM = 0.08;
/** 左右贴边用子种子的独立流（与抽场景、颜色数的流错开）。 */
const SIDE_STREAM = 0x73696465n;

const Params = chainParams(
  {
    ...PAID_SHAPE,
    subject_scale: z
      .number()
      .min(0.5)
      .max(0.95)
      .default(0.85)
      .meta({ title: "主体大小", description: "角色的高占画面高的比例（0.5–0.95，默认 0.85）；宽不超过画宽的 95%" }),
  },
  { candidates: { min: 1, max: 4, default: 2 }, count: 1 },
);
type P = PaidCommon & { readonly subject_scale: number };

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

/**
 * 背景：按子种子抽的场景，没有角色；色相多、明度近——许多中等柔和色块与宽色带（5–7 种鲜艳色相，相邻区域明度接近），
 * 无花纹、无黑、物件不描边，一切至少 3 格宽。背景要退后：高反差的花纹会和主体抢（RS-30 §5）。
 */
export function backgroundPrompt(size: ArtSize, colors: number, look: Look, bans: readonly string[]): string {
  return [
    `Very low-resolution pixel art background for a bead puzzle game: ${look.scene}, with no characters, no people and no animals. It is a backdrop behind a character: colorful, but it never competes with the character.`,
    `The whole picture is only ${size.width} pixels wide and ${size.height} pixels tall: every pixel is a large, crisp, equal-sized square block on one grid, upscaled with nearest-neighbor. Because the picture is so small, every shape and band is at least 3 pixels wide.`,
    "The scene is broken into many medium-sized soft shapes and wide color bands (each about 4 to 10 pixels across) in five to seven different bright hues such as pink, cyan, yellow, lilac, mint and orange; neighboring areas differ in hue but are close in brightness, so the background reads as a colorful mosaic with low contrast. Objects are simple shapes without dark outlines; no black, no very dark colors, no stripes, no checks, no zigzags, no thin lines, no single scattered pixels.",
    `The main colors are ${look.scheme} plus the other bright hues, about ${colors} colors in total: no anti-aliasing, no blur, no dithering.`,
    tail(bans, "No text, no letters, no frame, no border, no watermark"),
  ].join(" ");
}

/** 角色的格数：高占画面 `scale`、宽不超过画宽 95%，按包围盒宽高比；每边至少 4 格。 */
export function spriteCells(box: { w: number; h: number }, size: ArtSize, scale: number): [number, number] {
  const k = Math.max(box.w / (0.95 * size.width), box.h / (scale * size.height));
  return [Math.max(4, Math.round(box.w / k)), Math.max(4, Math.round(box.h / k))];
}

/**
 * 合成：角色贴底、偏向 `side` 一侧（-1 左、1 右）并越出画边 `CROP_SIDE` 宽、压出底边 `CROP_BOTTOM` 高，空格透出背景；
 * 角色外 8 邻域的背景格补成描边色——只在相邻的角色格不是深色时补（角色自己已有深色描边处不加厚）。
 */
export function composeSprite(sprite: Grid, background: readonly string[], size: ArtSize, side: -1 | 1) {
  const out = Math.round(sprite.width * CROP_SIDE);
  const dx = side < 0 ? -out : size.width - sprite.width + out;
  const dy = size.height - sprite.height + Math.round(sprite.height * CROP_BOTTOM);
  const fg = (x: number, y: number): string | null => {
    const [sx, sy] = [x - dx, y - dy];
    if (sx < 0 || sy < 0 || sx >= sprite.width || sy >= sprite.height) return null;
    const c = (sprite.rows[sy] as string)[sx] as string;
    return c === EMPTY_CELL ? null : c;
  };
  let ring = 0;
  const rows = Array.from({ length: size.height }, (_, y) => {
    let row = "";
    for (let x = 0; x < size.width; x++) {
      const own = fg(x, y);
      if (own !== null) {
        row += own;
        continue;
      }
      let light = false;
      for (let ny = y - 1; ny <= y + 1 && !light; ny++)
        for (let nx = x - 1; nx <= x + 1; nx++) {
          const n = fg(nx, ny);
          if (n !== null && lightness(n) >= DARK_LIGHTNESS) {
            light = true;
            break;
          }
        }
      if (light) ring++;
      row += light ? OUTLINE_KEY : ((background[y] as string)[x] as string);
    }
    return row;
  });
  return { grid: { width: size.width, height: size.height, rows } satisfies Grid, dx, dy, ring };
}

/** 角色贴哪一侧：按子种子。 */
export const spriteSide = (seed: bigint): -1 | 1 => (new SplitMix64(seed ^ SIDE_STREAM).below(2) === 0 ? -1 : 1);

export function restoreSprite(
  images: Readonly<Record<string, RgbaImage>>,
  size: ArtSize,
  params: Pick<ImageParams<P>, "colors" | "subject_scale">,
  seed: bigint,
) {
  const [character, scene] = [images.sprite, images.background];
  if (character === undefined || scene === undefined) throw new Error("restoreSprite needs a sprite and a background");
  const found = spriteLabels(character);
  if (!found.ok) return found;
  const [cols, rows] = spriteCells(found.box, size, params.subject_scale);
  const restored: Restored = restoreGrid(character, found.labels, found.box, cols, rows);
  if (restored.grid.rows.every((r) => r.replaceAll(EMPTY_CELL, "") === ""))
    return { ok: false as const, problem: "还原后角色没有一格" };
  const background = restorePixelArt(scene, size, params);
  const side = spriteSide(seed);
  const composed = composeSprite(restored.grid, background.tidied.grid.rows, size, side);
  const tidied = tidy(composed.grid, params.colors);
  // 保真分取两张里较低的：角色按自己的格还原的一致率、背景还原的一致率。
  const fidelity = Math.min(
    cellAgreement(restored, tidied.grid, tidied.recolor, composed.dx, composed.dy),
    background.fidelity,
  );
  return { ok: true as const, found, restored, background, composed, side, tidied, fidelity };
}

const spec: PaidChainSpec<P> = {
  chain: OPENAI_SPRITE,
  images: (subject, size, params, bans, seed) => {
    const look = pixelLook(seed);
    return [
      { role: "sprite", prompt: spritePrompt(subject, params.colors, look, bans), background: "transparent" },
      { role: "background", prompt: backgroundPrompt(size, params.colors, look, bans), background: "opaque" },
    ];
  },
  restore(images, size, params, seed) {
    const r = restoreSprite(images, size, params, seed);
    if (!r.ok) return r;
    const { found, restored, background, composed, side, tidied, fidelity } = r;
    return {
      ok: true,
      candidate: {
        grid: tidied.grid,
        fidelity: Math.round(fidelity * 1000) / 1000,
        detail: `角色 ${restored.grid.width}×${restored.grid.height} 贴${side < 0 ? "左" : "右"}，背景格内杂色 ${pct(background.restored.impurity)}，描边 ${composed.ring} 格，合并 ${tidied.merged} 色`,
      },
      notes: {
        background: found.background,
        share: pct(found.share),
        sprite: `${restored.grid.width}×${restored.grid.height}`,
        side: side < 0 ? "左" : "右",
        impurity: `${pct(restored.impurity)} / ${pct(background.restored.impurity)}`,
        drawn: background.drawn === null ? "—" : background.drawn,
        ring: composed.ring,
        merged: tidied.merged,
      },
    };
  },
  noteColumns: [
    { key: "background", label: "角色原图背景" },
    { key: "share", label: "角色占比" },
    { key: "sprite", label: "角色格数" },
    { key: "side", label: "贴边" },
    { key: "impurity", label: "格内杂色率 角色/背景" },
    { key: "drawn", label: "背景模型画的列数（估）" },
    { key: "ring", label: "补描边格数" },
    { key: "merged", label: "合并色数" },
  ],
};

export const artOpenaiSprite = defineJob({
  type: `bead_bus2.${OPENAI_SPRITE.key}`,
  title: OPENAI_SPRITE.title,
  description:
    "每张候选买两张图：gpt-image 出透明底的单个 Q 版角色与无角色的整幅背景（场景按种子抽，多色相低反差的拼色），分别还原成网格；角色放大到约占画高 85%、偏一侧贴底并被画边裁切，外缘补深色描边，合并到颜色上限；共用评估器评估、共用选择器挑选后落件。付费（每张候选两张图）",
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
    { key: "restore", title: "还原并合成" },
  ],
  timeout_ms: 600_000,
  run: (ctx, params) => runPaidChain(ctx, params as P, spec),
});
