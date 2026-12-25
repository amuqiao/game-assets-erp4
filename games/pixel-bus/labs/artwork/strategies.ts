import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { z } from "@erp4/sdk";
import { decodePng, encodePng, type RgbaImage } from "@erp4/sdk/png";
import { artworkPng, readArtworkPng } from "../../src/server/art/artwork-file.ts";
import { CHIBI_DEFAULT, generateChibi } from "../../src/server/art/chains/chibi/generate.ts";
import { recipeId } from "../../src/server/art/chains/pixel-openai/direction.ts";
import { sceneLabels, tidy } from "../../src/server/art/chains/pixel-openai/pixel.ts";
import { restoreWholeImage } from "../../src/server/art/chains/pixel-openai/pixel-art.ts";
import { aspectCrop, trimBorders } from "../../src/server/art/chains/pixel-openai/restore.ts";
import type { Grid } from "../../src/server/art/image.ts";
import type { ArtSize } from "../../src/server/art/sizes.ts";
import { EMPTY_CELL, PALETTE } from "../../src/shared/core/palette.ts";
import { PRODUCT_GRID_LIMITS } from "../../src/shared/sizes.ts";
import type { Input } from "./contracts.ts";

export const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
export const PERFECT_PIXEL = {
  revision: "72096de5cf1bff9102687c4f89af6f62c4273a86",
  file: "src/perfect_pixel/perfect_pixel_noCV2.py",
  sha256: "99cbd4e0a9febae704a9637aeba79c68d3e0731e494db17424533c4ef1642522",
} as const;
export class CandidateRejected extends Error {}

export interface SourceStrategy {
  readonly id: Input["kind"];
  produce(input: Input, ctx: SourceContext): Promise<Uint8Array>;
}
interface SourceContext {
  readonly directory: string;
  readonly size: ArtSize;
  readonly colors: number;
}
const file: SourceStrategy = {
  id: "file",
  async produce(input, ctx) {
    if (input.kind !== "file") throw Error("文件策略输入类型不符");
    const bytes = await readFile(resolve(ctx.directory, input.file));
    if (bytes.length > 32 * 1024 * 1024) throw Error("输入 PNG 超过 32 MiB");
    decodePng(bytes);
    return bytes;
  },
};
const chibi: SourceStrategy = {
  id: "chibi",
  async produce(input, ctx) {
    if (input.kind !== "chibi") throw Error("程序策略输入类型不符");
    return artworkPng(
      generateChibi(
        ctx.size.width,
        ctx.size.height,
        { ...CHIBI_DEFAULT, colors: Math.min(16, ctx.colors) },
        BigInt(input.seed),
      ).grid,
    );
  },
};
const gridSource: SourceStrategy = {
  id: "grid",
  async produce(input, ctx) {
    if (input.kind !== "grid") throw Error("网格策略输入类型不符");
    const bytes = await readFile(resolve(ctx.directory, input.file));
    if (bytes.length > 1024 * 1024) throw Error("输入网格超过 1 MiB");
    const grid = z
      .strictObject({
        width: z.int().min(1).max(PRODUCT_GRID_LIMITS.width),
        height: z.int().min(1).max(PRODUCT_GRID_LIMITS.height),
        rows: z.array(z.string().min(1).max(PRODUCT_GRID_LIMITS.width)).max(PRODUCT_GRID_LIMITS.height),
      })
      .parse(JSON.parse(bytes.toString()));
    const keys = new Set([EMPTY_CELL, ...PALETTE.map((p) => p.key)]);
    if (
      grid.rows.length !== grid.height ||
      grid.rows.some((row) => row.length !== grid.width || [...row].some((c) => !keys.has(c)))
    )
      throw Error("网格行列或调色板键不合法");
    return artworkPng(grid);
  },
};
export const SOURCE_STRATEGIES: readonly SourceStrategy[] = [file, gridSource, chibi];

export interface Processed {
  readonly image: RgbaImage;
  readonly grid?: Grid;
  readonly fidelity: number | null;
}
export interface ProcessorContext {
  readonly size: ArtSize;
  readonly colors: number;
  readonly directory: string;
  readonly name: string;
  readonly python: string;
  readonly perfectPixelRoot?: string;
}
export interface ProcessorStrategy {
  readonly id: "native" | "erp4" | "perfect_pixel";
  version(size: ArtSize): string;
  process(image: RgbaImage, ctx: ProcessorContext): Promise<Processed>;
}
const native: ProcessorStrategy = {
  id: "native",
  version: () => "1",
  async process(image) {
    const read = readArtworkPng(encodePng(image));
    if ("problems" in read) throw new CandidateRejected(read.problems.join("；"));
    return { image, grid: read.grid, fidelity: null };
  },
};
const erp4: ProcessorStrategy = {
  id: "erp4",
  version: (size) =>
    `${recipeId(size)}:${hash(
      Buffer.concat(
        [
          "../../src/server/art/chains/pixel-openai/grid.ts",
          "../../src/server/art/chains/pixel-openai/pixel-art.ts",
          "../../src/server/art/chains/pixel-openai/restore.ts",
          "../../src/server/art/chains/pixel-openai/pixel.ts",
          "../../src/server/art/merge.ts",
          "../../src/server/art/color.ts",
          "../../src/shared/core/palette.ts",
        ].map((path) => readFileSync(new URL(path, import.meta.url))),
      ),
    ).slice(0, 16)}`,

  async process(image, ctx) {
    const result = restoreWholeImage(image, ctx.size, ctx.colors);
    if (!result.ok) throw new CandidateRejected(result.problem);
    return { image: decodePng(artworkPng(result.grid)), grid: result.grid, fidelity: result.fidelity };
  },
};
const external: ProcessorStrategy = {
  id: "perfect_pixel",
  version: () => PERFECT_PIXEL.revision,
  async process(image, ctx) {
    if (!ctx.perfectPixelRoot) throw Error("PerfectPixel 未配置，请显式指定 --perfect-pixel-root");
    if (image.data.some((v, i) => i % 4 === 3 && v !== 255)) throw Error("当前 PerfectPixel RGB 适配不接受透明原图");
    const path = join(ctx.perfectPixelRoot, PERFECT_PIXEL.file);
    if (hash(await readFile(path)) !== PERFECT_PIXEL.sha256) throw Error("PerfectPixel 源码与固定版本摘要不符");
    const box = aspectCrop(trimBorders(image), ctx.size.width, ctx.size.height);
    const data = new Uint8Array(box.w * box.h * 4);
    for (let y = 0; y < box.h; y++)
      data.set(
        image.data.subarray(((y + box.y) * image.width + box.x) * 4, ((y + box.y) * image.width + box.x + box.w) * 4),
        y * box.w * 4,
      );
    const input = join(ctx.directory, `${ctx.name}.input.png`);
    const output = join(ctx.directory, `${ctx.name}.external.png`);
    await writeFile(input, encodePng({ width: box.w, height: box.h, data }));
    const bridge = fileURLToPath(new URL("./perfect_pixel.py", import.meta.url));
    await promisify(execFile)(
      ctx.python,
      [bridge, path, input, output, String(ctx.size.width), String(ctx.size.height)],
      { timeout: 90_000, maxBuffer: 1024 * 1024, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" } },
    );
    const restored = decodePng(await readFile(output));
    if (restored.width !== ctx.size.width || restored.height !== ctx.size.height)
      return { image: restored, fidelity: null };
    const labels = sceneLabels(restored);
    const rows = Array.from({ length: restored.height }, (_, y) =>
      Array.from({ length: restored.width }, (_, x) => {
        const index = labels.labels[y * restored.width + x] as number;
        return index < 0 ? EMPTY_CELL : (PALETTE[index] as (typeof PALETTE)[number]).key;
      }).join(""),
    );
    const grid = tidy({ width: restored.width, height: restored.height, rows }, ctx.colors).grid;
    return { image: decodePng(artworkPng(grid)), grid, fidelity: null };
  },
};
export const PROCESSOR_STRATEGIES: readonly ProcessorStrategy[] = [native, erp4, external];
