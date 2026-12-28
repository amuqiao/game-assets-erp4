// 原图坐标只在这里转成关卡网格。预览、候选和生产的精度、取样顺序与准入完全相同。
import { choice, z } from "@erp4/sdk";
import { decodePng, PNG_LIMITS } from "@erp4/sdk/png";
import { hasPngTrace } from "@erp4/sdk/png/trace";
import { EMPTY_CELL, PALETTE } from "../../../../shared/core/palette.ts";
import { admissionChecks, failedChecks, gridStats } from "../../admission.ts";
import { BASE64_MAX, IMPORT_PNG_MAX } from "../../archive.ts";
import { readArtworkImage } from "../../artwork-file.ts";
import { PALETTE_LAB, rgbToLab } from "../../color.ts";
import { mergeToN } from "../../merge.ts";
import { ART_CELLS_MAX, ART_SIZES, IMPORT_COMPOSITION, resolveArtSize } from "../../sizes.ts";

const coordinate = z
  .int()
  .min(0)
  .max(PNG_LIMITS.maxDimension - 1);
export const frame = {
  size: choice(Object.fromEntries(ART_SIZES.map((s) => [s.key, s.title]))).meta({ title: "目标画幅" }),
  x: coordinate.meta({ title: "左边 X（从 0 起）" }),
  y: coordinate.meta({ title: "上边 Y（从 0 起）" }),
  composition: choice(IMPORT_COMPOSITION).default("PRESET").meta({ title: "构图" }),
  map: z
    .boolean()
    .default(false)
    .meta({ title: "映射到游戏色卡", description: "按格中心采样，半透明以 128 为界。关闭时只接受原格原色。" }),
  scale: z
    .int()
    .min(1)
    .max(Math.floor(PNG_LIMITS.maxDimension / Math.min(...ART_SIZES.map((s) => Math.max(s.width, s.height)))))
    .default(1)
    .meta({ title: "每格原图像素边长", description: "大于 1 需开启映射。" }),
  edits: z
    .array(
      z.strictObject({
        x: coordinate,
        y: coordinate,
        color: choice({ ...Object.fromEntries(PALETTE.map((c) => [c.key, c.title])), [EMPTY_CELL]: "空格" }),
      }),
    )
    .min(1)
    .max(ART_CELLS_MAX)
    .optional()
    .meta({ title: "逐格修整", description: "合色后成图的零起点 x、y 和游戏色号 color，点号表示空格。每格至多一次。" }),
  limit: z
    .int()
    .min(1)
    .max(PALETTE.length)
    .optional()
    .meta({ title: "合色上限", description: "仅开启合色时填写，取值在画幅色数区间内。手工修整在合色之后。" }),
  merge: z.boolean().default(false).meta({ title: "合并近色和超限颜色" }),
};
export const imageParam = z
  .base64()
  .min(4)
  .max(BASE64_MAX)
  .refine((v) => Buffer.byteLength(v, "base64") <= IMPORT_PNG_MAX, "图片超过 512 KiB")
  .meta({
    title: "外部原图 PNG",
    contentEncoding: "base64",
    contentMediaType: "image/png",
    description: "至多 512 KiB，保留完整母版，勿用放大预览图。",
  });
const schema = z.strictObject(frame);
type Frame = z.output<typeof schema>;
type Image = ReturnType<typeof decodePng>;
export function readImage(bytes: Uint8Array) {
  try {
    const image = decodePng(bytes);
    if (hasPngTrace(bytes)) return "带来源记录的成品请走「导入关卡画作」核对记录，再引用已采用的关卡画作取景";
    return image;
  } catch (e) {
    if (e instanceof Error) return `无法读取 PNG：${e.message}`;
    throw e;
  }
}
function nearest(r: number, g: number, b: number) {
  const [l, a, c] = rgbToLab(r, g, b);
  let best = Infinity,
    index = 0;
  PALETTE_LAB.forEach(([ll, aa, cc], i) => {
    const d = (l - ll) ** 2 + (a - aa) ** 2 + (c - cc) ** 2;
    if (d < best) {
      best = d;
      index = i;
    }
  });
  const chosen = PALETTE[index];
  if (!chosen) throw Error("色卡和 Lab 索引不一致");
  return chosen.rgb;
}
export function invalidFrame(p: Frame) {
  const { width, height, colors } = resolveArtSize(p.size, p.composition);
  if (p.limit !== undefined && (!p.merge || p.limit < colors.min || p.limit > colors.max))
    return "合色上限需要开启合色且在画幅色数区间内";
  const seen = new Set<number>();
  for (const { x, y } of p.edits ?? []) {
    if (x >= width || y >= height) return "修整坐标超出目标画幅";
    const index = y * width + x;
    if (seen.has(index)) return "修整坐标重复";
    seen.add(index);
  }
  return undefined;
}
export function crop(image: Image, p: Frame) {
  const issue = invalidFrame(p);
  if (issue) return issue;
  const size = resolveArtSize(p.size, p.composition);
  const { width, height } = size;
  const { scale, x, y } = p;
  if (!p.map && scale !== 1) return "逐格取景要求每格 1 像素，缩小请先选择映射";
  if (x + width * scale > image.width || y + height * scale > image.height)
    return "取景框超出原图，请移动取景框或选择更小的画幅";
  const data = new Uint8Array(width * height * 4);
  const offset = Math.floor(scale / 2);
  const rgba = new DataView(image.data.buffer, image.data.byteOffset, image.data.byteLength);
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      const src = ((y + j * scale + offset) * image.width + x + i * scale + offset) * 4;
      const dest = (j * width + i) * 4;
      if (!p.map) data.set(image.data.subarray(src, src + 4), dest);
      else if (rgba.getUint8(src + 3) >= 128) {
        data.set(nearest(rgba.getUint8(src + 0), rgba.getUint8(src + 1), rgba.getUint8(src + 2)), dest);
        data[dest + 3] = 255;
      }
    }
  const read = readArtworkImage({ width, height, data });
  if ("problems" in read) return `原格不是游戏色卡，请检查原图或选择映射。${read.problems.join("；")}`;
  const { grid: base, steps } = p.merge
    ? mergeToN(read.grid, p.limit ?? size.colors.max)
    : { grid: read.grid, steps: [] };
  const rows = [...base.rows];
  for (const { x, y, color } of p.edits ?? []) {
    const row = rows[y];
    if (row === undefined) throw Error("取景行缺失");
    rows[y] = row.slice(0, x) + color + row.slice(x + 1);
  }
  const grid = { ...base, rows };
  const checks = admissionChecks(grid, size);
  const stats = gridStats(grid);
  return {
    rows: [...grid.rows],
    problems: failedChecks(checks),
    colors: stats.colors,
    empty: stats.empty,
    merges: steps.map((s) => `${s.from} → ${s.into}`),
    checks: checks.map(({ title, actual, expected, ok }) => ({ title, actual, expected, ok })),
  };
}

// 有界九点探测。优先准入，再按四边的颜色跳变减少截断复杂边界，平手取靠近中心的框。
export function suggest(image: Image, p: Frame) {
  const { width, height } = resolveArtSize(p.size, p.composition);
  const dx = image.width - width * p.scale,
    dy = image.height - height * p.scale;
  if (dx < 0 || dy < 0) return [];
  const points = (n: number) => [...new Set([0, Math.round(n / 2), n])];
  const list = [];
  for (const x of points(dx))
    for (const y of points(dy)) {
      const result = crop(image, { ...p, x, y });
      if (typeof result === "string") continue;
      const { rows, colors, problems } = result;
      const sides = [
        ...rows.slice(0, 1),
        ...rows.slice(-1),
        rows.map((r) => r[0]).join(""),
        rows.map((r) => r.at(-1)).join(""),
      ];
      const cuts = sides.reduce((n, s) => n + [...s].filter((c, i) => i > 0 && c !== s[i - 1]).length, 0);
      list.push({ x, y, colors, cuts, admitted: problems.length === 0, rows });
    }
  const distance = (q: { x: number; y: number }) => Math.abs(q.x * 2 - dx) + Math.abs(q.y * 2 - dy);
  return list
    .sort((a, b) => Number(b.admitted) - Number(a.admitted) || a.cuts - b.cuts || distance(a) - distance(b))
    .slice(0, 3);
}
