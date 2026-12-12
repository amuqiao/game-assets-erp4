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

/**
 * 键色网格图替身（M11 阶段 2a+）：每格的色块改成纯品红（左浅右深的明暗），中间留一块蓝色「车窗」作不上色的细节。
 */
export function keyedSheet(width: number, height: number, columns: number, rows: number, skip: readonly number[] = []) {
  const image = gridSheetPixels(width, height, columns, rows, skip);
  const [cw, ch] = [Math.floor(width / columns), Math.floor(height / rows)];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      if (image.data[o + 3] === 0) continue;
      const [cx, cy] = [(x % cw) / cw, (y % ch) / ch];
      const window = cx > 0.4 && cx < 0.6 && cy > 0.4 && cy < 0.6;
      const v = Math.round(255 * (1 - 0.5 * (cx - 0.25) * 2));
      image.data.set(window ? [30, 60, 230, 255] : [v, 0, v, 255], o);
    }
  return encodePng(image);
}
