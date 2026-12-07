// 像素画链路「OpenAI 角色 + 程序背景」（B2-0016 §7）：gpt-image 出透明背景的单个可爱角色像素画，还原成网格作前景
// （`restore.ts`），贴到按种子生成的忙碌背景（`background.ts`）上，前景外缘补一圈深色描边，再合并到颜色上限。
// 背景确定、不花钱；只有角色是买的。
import { defineJob, z } from "@erp4/sdk";
import type { RgbaImage } from "@erp4/sdk/png";
import { EMPTY_CELL } from "../../../../shared/palette.ts";
import type { Grid } from "../../image.ts";
import { lightness } from "../../process/index.ts";
import type { ArtSize } from "../../sizes.ts";
import { type ChainInfo, chainParams } from "../kit.ts";
import { busyBackground } from "./background.ts";
import { type ImageParams, PAID_SHAPE, type PaidChainSpec, type PaidCommon, runPaidChain } from "./orchestrate.ts";
import { DARK_LIGHTNESS, spriteLabels, tidy } from "./pixel.ts";
import { cellAgreement, type Restored, restoreGrid } from "./restore.ts";

export const OPENAI_SPRITE: ChainInfo = {
  key: "art_openai_sprite",
  title: "OpenAI 角色 + 程序背景",
  version: 2,
  source_kind: "generated",
};

/** 描边色：调色板的黑。 */
export const OUTLINE_KEY = "a";

const Params = chainParams(
  {
    ...PAID_SHAPE,
    subject_scale: z
      .number()
      .min(0.5)
      .max(0.95)
      .default(0.8)
      .meta({ title: "主体大小", description: "角色的长边占画面对应边的比例（0.5–0.95，默认 0.8）" }),
    busy: z
      .number()
      .min(0)
      .max(1)
      .default(0.5)
      .meta({ title: "背景密度", description: "背景彩纸屑的多少（0–1，默认 0.5）" }),
  },
  { candidates: { min: 1, max: 4, default: 2 }, count: 1 },
);
type P = PaidCommon & { readonly subject_scale: number; readonly busy: number };

const pct = (v: number) => `${Math.round(v * 1000) / 10}%`;

/** 提示词：单个可爱角色的 16-bit 像素画、透明背景、深色闭合描边、饱和平涂；末尾接生效的画面禁令。 */
export function spritePrompt(subject: string, size: ArtSize, colors: number, bans: readonly string[]): string {
  const cells = Math.round(Math.max(size.width, size.height) * 0.8);
  return [
    `A single 16-bit retro video game pixel art sprite of ${subject}, cute chibi style with a big head, centered, alone on a fully transparent background.`,
    `About ${cells} pixels tall: every pixel is a large, crisp, equal-sized square block, aligned to one grid, upscaled with nearest-neighbor so the blocks stay sharp.`,
    "A thick, dark, closed outline one pixel wide around the whole character and around each part.",
    `Bold saturated flat colors, about ${Math.max(4, colors - 4)} colors: no gradients, no anti-aliasing, no blur, no soft shading.`,
    ["No background, no ground, no shadow, no text, no frame, no watermark", ...bans.map((b) => `no ${b}`)].join(", ") +
      ".",
  ].join(" ");
}

/** 角色的格数：长边占画面 `scale`，按包围盒宽高比，每边至少 4 格、四周至少留 1 格背景。 */
export function spriteCells(box: { w: number; h: number }, size: ArtSize, scale: number): [number, number] {
  const k = Math.max(box.w / (scale * size.width), box.h / (scale * size.height));
  const clamp = (v: number, max: number) => Math.min(max, Math.max(4, Math.round(v)));
  return [clamp(box.w / k, size.width - 2), clamp(box.h / k, size.height - 2)];
}

/**
 * 合成：前景放在水平居中、偏下（上方留白占 60%）处，空格透出背景；前景外 8 邻域的背景格补成描边色——只在相邻的
 * 前景格不是深色时补（前景自己已有深色描边处不加厚）。
 */
export function composeSprite(sprite: Grid, background: readonly string[], size: ArtSize) {
  const [dx, dy] = [Math.floor((size.width - sprite.width) / 2), Math.round((size.height - sprite.height) * 0.6)];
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

export function restoreSprite(
  image: RgbaImage,
  size: ArtSize,
  params: Pick<ImageParams<P>, "colors" | "subject_scale" | "busy">,
  seed: bigint,
) {
  const found = spriteLabels(image);
  if (!found.ok) return found;
  const [cols, rows] = spriteCells(found.box, size, params.subject_scale);
  const restored: Restored = restoreGrid(image, found.labels, found.box, cols, rows);
  const used = [...new Set(restored.grid.rows.join("").replaceAll(EMPTY_CELL, ""))];
  if (used.length === 0) return { ok: false as const, problem: "还原后角色没有一格" };
  const background = busyBackground(size.width, size.height, seed, params.busy, used);
  const composed = composeSprite(restored.grid, background.rows, size);
  const tidied = tidy(composed.grid, params.colors);
  const fidelity = cellAgreement(restored, tidied.grid, tidied.recolor, composed.dx, composed.dy);
  return { ok: true as const, found, restored, background, composed, tidied, fidelity };
}

const spec: PaidChainSpec<P> = {
  chain: OPENAI_SPRITE,
  background: "transparent",
  prompt: (subject, size, params, bans) => spritePrompt(subject, size, params.colors, bans),
  restore(image, size, params, seed) {
    const r = restoreSprite(image, size, params, seed);
    if (!r.ok) return r;
    const { found, restored, background, composed, tidied, fidelity } = r;
    return {
      ok: true,
      candidate: {
        grid: tidied.grid,
        fidelity: Math.round(fidelity * 1000) / 1000,
        detail: `角色 ${restored.grid.width}×${restored.grid.height}，背景 ${background.stripe}·${background.shapes} 个图形，描边 ${composed.ring} 格，合并 ${tidied.merged} 色`,
      },
      notes: {
        background: found.background,
        share: pct(found.share),
        sprite: `${restored.grid.width}×${restored.grid.height}`,
        capture: `${pct(restored.x.capture)} / ${pct(restored.y.capture)}`,
        impurity: pct(restored.impurity),
        pattern: `${background.stripe}·${background.shapes}`,
        ring: composed.ring,
        merged: tidied.merged,
      },
    };
  },
  noteColumns: [
    { key: "background", label: "原图背景" },
    { key: "share", label: "主体占比" },
    { key: "sprite", label: "角色格数" },
    { key: "capture", label: "格界命中边能量 横/纵" },
    { key: "impurity", label: "格内杂色率" },
    { key: "pattern", label: "背景底纹·图形数" },
    { key: "ring", label: "补描边格数" },
    { key: "merged", label: "合并色数" },
  ],
};

export const artOpenaiSprite = defineJob({
  type: `bead_bus2.${OPENAI_SPRITE.key}`,
  title: OPENAI_SPRITE.title,
  description:
    "gpt-image 出透明背景的单个可爱角色像素画（每个候选买一张，默认 2），按格数还原成网格作前景，贴到按种子生成的忙碌背景（条纹底 + 彩纸屑、星星、圆点）上，前景外缘补一圈深色描边，合并到颜色上限；共用评估器评估、共用选择器挑选后落件。背景免费确定，只有角色付费",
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
