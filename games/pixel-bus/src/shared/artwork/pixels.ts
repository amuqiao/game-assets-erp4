import { EMPTY_CELL, PALETTE } from "../core/palette.ts";
import type { Grid } from "./image.ts";

export type Pixels = { width: number; height: number; data: Uint8Array };
const byRgb = new Map(PALETTE.map((c) => [(c.rgb[0] << 16) | (c.rgb[1] << 8) | c.rgb[2], c.key]));
const SHOWN = 3;

export function readArtworkImage(image: Pixels): { grid: Grid } | { problems: string[] } {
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
