// Lanczos 重采样（ADR-0042 §6，2026-12-14）：不透明背景放大到 @3x 用。`resizeRgba` 的面积平均放大时等于最近邻，背景会
// 出马赛克；这里按 Lanczos-3（可分离、预乘 alpha、固定遍历顺序，同输入同输出）放大或缩小。
// 自研理由：仓库里的图像库只有 fast-png（编解码，没有重采样）；pica / sharp 等是新的运行时依赖（sharp 还带原生二进制），
// 按 ADR-0004 须先改 ADR 并经用户确认，而这里只要 60 行纯 TS。
import type { ProcessIdentity, RgbaImage } from "./frames.ts";

export const LANCZOS_PROCESS: ProcessIdentity = Object.freeze({ id: "resize_lanczos", version: 1 });

const LOBES = 3;
const lanczos = (x: number): number => {
  if (x === 0) return 1;
  if (Math.abs(x) >= LOBES) return 0;
  const px = Math.PI * x;
  return (LOBES * Math.sin(px) * Math.sin(px / LOBES)) / (px * px);
};

/** 一条轴上目标每个像素的源范围与归一化权重（缩小时核按比例加宽，等于带抗锯齿的缩小）。 */
function weightsFor(sourceLength: number, targetLength: number): { start: number; weights: number[] }[] {
  const ratio = sourceLength / targetLength;
  const stretch = Math.max(1, ratio);
  const radius = LOBES * stretch;
  return Array.from({ length: targetLength }, (_, t) => {
    const center = (t + 0.5) * ratio - 0.5;
    const start = Math.max(0, Math.ceil(center - radius));
    const end = Math.min(sourceLength - 1, Math.floor(center + radius));
    const weights: number[] = [];
    for (let s = start; s <= end; s++) weights.push(lanczos((s - center) / stretch));
    const sum = weights.reduce((a, b) => a + b, 0);
    return { start, weights: weights.map((w) => w / sum) };
  });
}

/** Lanczos-3 缩放到 `width` × `height`（先横后纵，预乘 alpha，结果夹在 0–255）。 */
export function resizeLanczos(image: RgbaImage, width: number, height: number): RgbaImage {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1)
    throw new RangeError(`resize to ${width}×${height}`);
  const { width: sw, height: sh, data } = image;
  const premultiplied = new Float64Array(sw * sh * 4);
  for (let p = 0; p < sw * sh; p++) {
    const alpha = (data[p * 4 + 3] as number) / 255;
    for (let c = 0; c < 3; c++) premultiplied[p * 4 + c] = (data[p * 4 + c] as number) * alpha;
    premultiplied[p * 4 + 3] = data[p * 4 + 3] as number;
  }
  const columns = weightsFor(sw, width);
  const across = new Float64Array(sh * width * 4);
  for (let y = 0; y < sh; y++)
    for (let x = 0; x < width; x++) {
      const { start, weights } = columns[x] as (typeof columns)[number];
      for (let c = 0; c < 4; c++) {
        let sum = 0;
        for (let i = 0; i < weights.length; i++)
          sum += (premultiplied[(y * sw + start + i) * 4 + c] as number) * (weights[i] as number);
        across[(y * width + x) * 4 + c] = sum;
      }
    }
  const rows = weightsFor(sh, height);
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const { start, weights } = rows[y] as (typeof rows)[number];
    for (let x = 0; x < width; x++) {
      const sum = [0, 0, 0, 0];
      for (let i = 0; i < weights.length; i++)
        for (let c = 0; c < 4; c++)
          sum[c] = (sum[c] as number) + (across[((start + i) * width + x) * 4 + c] as number) * (weights[i] as number);
      const alpha = Math.min(255, Math.max(0, sum[3] as number));
      const o = (y * width + x) * 4;
      for (let c = 0; c < 3; c++)
        out[o + c] = alpha <= 0 ? 0 : Math.min(255, Math.max(0, Math.round(((sum[c] as number) * 255) / alpha)));
      out[o + 3] = Math.round(alpha);
    }
  }
  return { width, height, data: out };
}
