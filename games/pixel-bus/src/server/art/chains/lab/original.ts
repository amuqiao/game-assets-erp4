// 固定工具、超时、依赖版本与工作目录。Job 参数不含路径、命令或网络地址。
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { decodePng, encodePng, type RgbaImage } from "@erp4/sdk/png";
import type { ArtSize } from "../../sizes.ts";
import { aspectCrop } from "../pixel-openai/restore.ts";

export const PERFECT_PIXEL = {
  revision: "72096de5cf1bff9102687c4f89af6f62c4273a86",
  file: "src/perfect_pixel/perfect_pixel_noCV2.py",
  sha256: "99cbd4e0a9febae704a9637aeba79c68d3e0731e494db17424533c4ef1642522",
} as const;
const tools = fileURLToPath(
  new URL("../../../../../../../var/scratch/games/pixel-bus/artwork-lab-tools/", import.meta.url),
);
const adapter = fileURLToPath(new URL("./original.py", import.meta.url));
const pinned = {
  perfect: { ...PERFECT_PIXEL, file: join("perfect-pixel", PERFECT_PIXEL.file), local: "source.py" },
  pixeloe: {
    revision: "0.0.2",
    file: "pixeloe-0.0.2.tar.gz",
    local: "source.tar.gz",
    sha256: "41caadbb14535c608e3a2ac74891489ec7e12969959d71539aa7426afa902489",
  },
};
export type Original = keyof typeof pinned;
export async function runOriginal(method: Original, image: RgbaImage, size: ArtSize) {
  if (image.data.some((v, i) => i % 4 === 3 && v !== 255)) throw Error("原版算法只支持不透明原图");
  const box = aspectCrop({ x: 0, y: 0, w: image.width, h: image.height }, size.width, size.height);
  if (box.w < size.width || box.h < size.height) throw Error("取景小于目标画幅");
  const data = new Uint8Array(box.w * box.h * 4);
  for (let y = 0; y < box.h; y++) {
    const start = ((box.y + y) * image.width + box.x) * 4;
    data.set(image.data.subarray(start, start + box.w * 4), y * box.w * 4);
  }
  const tool = pinned[method];
  const dir = await mkdtemp(join(tmpdir(), "art-lab-"));
  try {
    const source = await readFile(join(tools, tool.file));
    if (createHash("sha256").update(source).digest("hex") !== tool.sha256) throw Error("上游源码与登记摘要不符");
    await writeFile(join(dir, tool.local), source);
    await writeFile(join(dir, "input.png"), encodePng({ width: box.w, height: box.h, data }));
    await promisify(execFile)(
      join(tools, "venv/bin/python"),
      ["-I", "-B", adapter, method, String(size.width), String(size.height)],
      {
        cwd: dir,
        timeout: 90_000,
        killSignal: "SIGKILL",
        maxBuffer: 64 * 1024,
        env: { OPENBLAS_NUM_THREADS: "1", OMP_NUM_THREADS: "1" },
      },
    );
    const cells = decodePng(await readFile(join(dir, "cells.png")));
    if (cells.width !== size.width || cells.height !== size.height)
      throw Error(`上游返回 ${cells.width}×${cells.height}，要求 ${size.title}，未二次缩放`);
    return { cells, detail: `上游版本 ${tool.revision}，取景 ${box.w}×${box.h}@${box.x},${box.y}` };
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT")
      throw Error(`请按实验室 README 配置 Python 与 ${tool.file}，检查工具输出`, { cause: error });
    throw error;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
