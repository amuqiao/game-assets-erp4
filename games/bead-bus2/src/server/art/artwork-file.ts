// 画作件的原件（B2-0005 §5）：PNG，一像素一珠；空格完全透明，其余像素是调色板颜色、完全不透明。写出、读回与
// `validate_content`（拒绝半透明像素与非调色板颜色，核对属性，并按属性里的目标行再准入一次）。
import type { AttributeValues } from "@erp4/sdk";
import { decodePng, encodePng, PngError } from "@erp4/sdk/png";
import { CURVE_ROWS, type CurveRowSpec, rowTier } from "../../shared/curve.ts";
import { EMPTY_CELL, PALETTE, paletteColor } from "../../shared/palette.ts";
import { admissionChecks, failedChecks, gridStats } from "./admission.ts";
import type { Grid } from "./image.ts";

export const PNG_MEDIA_TYPE = "image/png";

/** 画作 PNG：调色板色不透明，空格全透明；同一网格同样的字节。 */
export function artworkPng(grid: Grid): Uint8Array {
  const data = new Uint8Array(grid.width * grid.height * 4);
  grid.rows.forEach((row, y) => {
    [...row].forEach((cell, x) => {
      if (cell === EMPTY_CELL) return;
      const [r, g, b] = paletteColor(cell).rgb;
      data.set([r, g, b, 255], (y * grid.width + x) * 4);
    });
  });
  return encodePng({ width: grid.width, height: grid.height, data });
}

const byRgb = new Map(PALETTE.map((c) => [(c.rgb[0] << 16) | (c.rgb[1] << 8) | c.rgb[2], c.key]));
const SHOWN = 3;

/** 读回画作 PNG 的网格，或它不是画作的原因（坏文件是原因，不抛错）。 */
export function readArtworkPng(bytes: Uint8Array): { grid: Grid } | { problems: string[] } {
  let image: ReturnType<typeof decodePng>;
  try {
    image = decodePng(bytes);
  } catch (error) {
    if (error instanceof PngError) return { problems: [`PNG 无法读取（${error.code}）：${error.message}`] };
    throw error;
  }
  const rows: string[] = [];
  const bad: string[] = [];
  let badCount = 0;
  for (let y = 0; y < image.height; y++) {
    let row = "";
    for (let x = 0; x < image.width; x++) {
      const o = (y * image.width + x) * 4;
      const [r, g, b, a] = [image.data[o], image.data[o + 1], image.data[o + 2], image.data[o + 3]] as number[];
      const key = a === 255 ? byRgb.get(((r as number) << 16) | ((g as number) << 8) | (b as number)) : undefined;
      if (a === 0) row += EMPTY_CELL;
      else if (key !== undefined) row += key;
      else {
        badCount += 1;
        if (bad.length < SHOWN) bad.push(`(${x},${y}) rgba(${r},${g},${b},${a})`);
        row += EMPTY_CELL;
      }
    }
    rows.push(row);
  }
  if (badCount > 0)
    return { problems: [`${badCount} 个像素既不是不透明的调色板颜色，也不是全透明，如 ${bad.join("、")}`] };
  return { grid: { width: image.width, height: image.height, rows } };
}

/** 画作件的属性（B2-0005 §5）：量由网格测得。 */
export function artworkAttributes(title: string, row: CurveRowSpec, grid: Grid): AttributeValues {
  const stats = gridStats(grid);
  return {
    title,
    row_key: row.key,
    tier: row.tier,
    width: stats.width,
    height: stats.height,
    beads: stats.beads,
    colors: stats.colors,
    min_color_beads: stats.minColorBeads,
  };
}

/** `artwork.validate_content`：原件是调色板 PNG、量与属性一致、对属性里的目标行准入。 */
export function validateArtworkContent(content: Uint8Array, attributes: AttributeValues): readonly string[] {
  const read = readArtworkPng(content);
  if ("problems" in read) return read.problems;
  const row = CURVE_ROWS.find((r) => r.key === attributes.row_key);
  if (row === undefined) return [`属性 row_key 为 ${String(attributes.row_key)}，不是曲线行`];
  const problems: string[] = [];
  if (attributes.tier !== rowTier(row).id)
    problems.push(`属性 tier 为 ${String(attributes.tier)}，曲线行 ${row.key} 的档位是 ${rowTier(row).id}`);
  const stats = gridStats(read.grid);
  const measured: Record<string, number> = {
    width: stats.width,
    height: stats.height,
    beads: stats.beads,
    colors: stats.colors,
    min_color_beads: stats.minColorBeads,
  };
  for (const [name, value] of Object.entries(measured))
    if (attributes[name] !== value) problems.push(`属性 ${name} 为 ${String(attributes[name])}，画作实际为 ${value}`);
  problems.push(...failedChecks(admissionChecks(read.grid, row)));
  return problems;
}

/** 关卡内嵌画作的形状（`ArtworkGrid`，B2-0003 §1）：调色板只含用到的颜色，按调色板序。 */
export function artworkGridOf(grid: Grid): {
  width: number;
  height: number;
  palette: Record<string, string>;
  rows: string[];
} {
  const used = new Set(grid.rows.join("").replaceAll(EMPTY_CELL, ""));
  const palette = Object.fromEntries(PALETTE.filter((c) => used.has(c.key)).map((c) => [c.key, c.hex]));
  return { width: grid.width, height: grid.height, palette, rows: [...grid.rows] };
}
