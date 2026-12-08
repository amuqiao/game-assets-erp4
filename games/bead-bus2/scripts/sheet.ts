// 拼图：把若干画作 / 角色 / 背景 PNG 按行列拼成一张对照图（每珠放大 scale 倍，透明格画成灰格底），缺的格留白。
import { decodePng, encodePng } from "@erp4/sdk/png";

const CHECK = [
  [230, 230, 230],
  [200, 200, 200],
] as const;

/** `rows[r][c]` 是一张 PNG 的字节或 null（留白）；每格按最大的图对齐。 */
export function contactSheet(rows: readonly (readonly (Uint8Array | null)[])[], scale = 6, gap = 10): Uint8Array {
  const images = rows.map((row) => row.map((bytes) => (bytes === null ? null : decodePng(bytes))));
  const all = images.flat().filter((im) => im !== null);
  if (all.length === 0) throw new Error("contact sheet has no image");
  const cellW = Math.max(...all.map((im) => im.width)) * scale + gap;
  const cellH = Math.max(...all.map((im) => im.height)) * scale + gap;
  const cols = Math.max(...images.map((row) => row.length));
  const [w, h] = [cols * cellW, images.length * cellH];
  const data = new Uint8Array(w * h * 4).fill(255);
  for (const [r, row] of images.entries())
    for (const [c, im] of row.entries()) {
      if (im === null) continue;
      for (let y = 0; y < im.height; y++)
        for (let x = 0; x < im.width; x++) {
          const i = (y * im.width + x) * 4;
          const rgb =
            (im.data[i + 3] as number) < 128
              ? CHECK[((x >> 1) + (y >> 1)) % 2]
              : [im.data[i], im.data[i + 1], im.data[i + 2]];
          for (let dy = 0; dy < scale; dy++)
            for (let dx = 0; dx < scale; dx++) {
              const o = ((r * cellH + y * scale + dy) * w + c * cellW + x * scale + dx) * 4;
              data.set([...(rgb as number[]), 255], o);
            }
        }
    }
  return encodePng({ width: w, height: h, data, channels: 4 });
}
