import { PALETTE } from "../core/palette.ts";
import { PICTURE_MIN_DELTA_E } from "../limits.ts";
import { admissionChecks, failedChecks, gridStats } from "./admission.ts";
import { PALETTE_LAB, rgbToLab } from "./color.ts";
import type { Grid } from "./image.ts";
import { mergeToN, pairReadings } from "./merge.ts";
import { type Pixels as Image, readArtworkImage } from "./pixels.ts";
import { type ImportComposition, resolveArtSize } from "./sizes.ts";
import { regionStats } from "./texture.ts";

export interface Frame {
  size: string;
  composition: ImportComposition;
  x: number;
  y: number;
  scale: number;
  map: boolean;
  merge: boolean;
  limit?: number | undefined;
  edits?: { x: number; y: number; color: string }[] | undefined;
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
export function sample(image: Image, p: Frame) {
  const issue = invalidFrame(p);
  if (issue) return issue;
  const { width, height } = resolveArtSize(p.size, p.composition);
  const { scale, x, y } = p;
  if (!p.map && scale !== 1) return "逐格取景要求每格 1 像素，缩小请先选择映射";
  if (x < 0 || y < 0 || x + width * scale > image.width || y + height * scale > image.height)
    return "取景框超出原图，请移动取景框或选择更小的画幅";
  const data = new Uint8Array(width * height * 4);
  const offset = Math.floor(scale / 2);
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      const src = ((y + j * scale + offset) * image.width + x + i * scale + offset) * 4;
      data.set(image.data.subarray(src, src + 4), (j * width + i) * 4);
    }
  return data;
}

export function crop(image: Image, p: Frame) {
  const sampled = sample(image, p);
  return typeof sampled === "string" ? sampled : processSamples(sampled, p);
}

// 样本始终为映射前的 RGBA8。只在此处映射、合色、修整和准入。
export function processSamples(raw: Uint8Array, p: Frame) {
  const issue = invalidFrame(p);
  if (issue) return issue;
  const size = resolveArtSize(p.size, p.composition);
  const { width, height } = size;
  if (raw.length !== width * height * 4) return "样本数量与目标画幅不匹配";
  const data = p.map ? new Uint8Array(raw.length) : raw;
  if (p.map) {
    const rgba = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    for (let i = 0; i < data.length; i += 4)
      if (rgba.getUint8(i + 3) >= 128) {
        data.set(nearest(rgba.getUint8(i), rgba.getUint8(i + 1), rgba.getUint8(i + 2)), i);
        data[i + 3] = 255;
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
// 仅用户正在看的成图需要读数。九点候选、实际 Job 都不额外重复量测。
export function readings(grid: Grid) {
  const pairs = pairReadings(grid).sort((a, b) => a.deltaE - b.deltaE);
  const cells: number[] = [];
  return {
    ...regionStats(grid, (index) => cells.push(index)),
    single_cells: cells,
    threshold: PICTURE_MIN_DELTA_E,
    pairs: pairs
      .filter((p, i) => i === 0 || p.deltaE < PICTURE_MIN_DELTA_E)
      .map(({ pair, deltaE }) => ({ a: pair[0], b: pair[1], delta_e: deltaE })),
  };
}
export function preview(image: Image | string, p: Frame, suggestFrames = false) {
  const result = typeof image === "string" ? image : crop(image, p);
  if (typeof result === "string")
    return {
      rows: [],
      colors: 0,
      empty: 0,
      problems: [result],
      merges: [],
      checks: [],
      analysis: null,
      candidates: suggestFrames && typeof image !== "string" ? suggest(image, p) : [],
    };
  return {
    ...result,
    analysis: readings({ rows: result.rows, width: result.rows[0]?.length ?? 0, height: result.rows.length }),
    candidates: suggestFrames && typeof image !== "string" ? suggest(image, p) : [],
  };
}
