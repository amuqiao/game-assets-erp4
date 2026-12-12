// 网格图替身（ADR-0042 §4）：透明画布按列 × 行等分，每格中间画一块不透明的色块（一格一种颜色）；`skip` 里的格留空。
import { encodePng } from "@erp4/sdk/png";

export function gridSheetPixels(
  width: number,
  height: number,
  columns: number,
  rows: number,
  skip: readonly number[] = [],
): { width: number; height: number; data: Uint8Array } {
  const data = new Uint8Array(width * height * 4);
  const [cw, ch] = [Math.floor(width / columns), Math.floor(height / rows)];
  for (let i = 0; i < columns * rows; i++) {
    if (skip.includes(i)) continue;
    const [x0, y0] = [(i % columns) * cw, Math.floor(i / columns) * ch];
    const color = [40 + ((i * 70) % 200), 200 - ((i * 50) % 150), 90, 255];
    for (let y = y0 + Math.floor(ch / 4); y < y0 + Math.floor((ch * 3) / 4); y++)
      for (let x = x0 + Math.floor(cw / 4); x < x0 + Math.floor((cw * 3) / 4); x++)
        data.set(color, (y * width + x) * 4);
  }
  return { width, height, data };
}

export const gridSheet = (width: number, height: number, columns: number, rows: number, skip: readonly number[] = []) =>
  encodePng(gridSheetPixels(width, height, columns, rows, skip));
