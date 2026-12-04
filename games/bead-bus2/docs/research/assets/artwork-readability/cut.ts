// 每张真实生图原图按「铺满」构图规整到一组尺寸（4 个铺满预设 + 两档更小的铺满网格 12×13、17×18），
// 记下保真分与代码指标，网格写成 PNG（一格一像素）供视觉模型放大后读。只用游戏管线，不改仓库。
import { readFileSync, writeFileSync } from "node:fs";
import { artworkPng } from "/Users/admin/Code/Game/other/game-assets-erp4/games/bead-bus2/src/server/art/artwork-file.ts";
import { assessImage } from "/Users/admin/Code/Game/other/game-assets-erp4/games/bead-bus2/src/server/art/pipeline.ts";
import { ART_SIZES, type ArtSize } from "/Users/admin/Code/Game/other/game-assets-erp4/games/bead-bus2/src/server/art/sizes.ts";
import { textureOf } from "/Users/admin/Code/Game/other/game-assets-erp4/games/bead-bus2/src/server/art/texture.ts";

const dir = process.argv[2] as string;
const rows = JSON.parse(readFileSync(`${dir}/evidence.json`, "utf8")) as { id: string; size: string; theme: string }[];
const scene = (key: string, w: number, h: number, colors: number): ArtSize =>
  ({ key, title: `${w}×${h}`, width: w, height: h, composition: "SCENE", canvas: "1024x1024", colors: { min: 2, max: colors }, smax: 15 }) as unknown as ArtSize;
const SIZES: ArtSize[] = [
  scene("g12x13", 12, 13, 8),
  scene("g17x18", 17, 18, 12),
  ...ART_SIZES.filter((s) => s.composition === "SCENE"),
];
const out: unknown[] = [];
for (const r of rows) {
  if (r.size === "s17x18") continue; // 单主体留白图不按铺满切
  const bytes = new Uint8Array(readFileSync(`${dir}/img/${r.id}.png`));
  for (const size of SIZES) {
    const a = assessImage(bytes, size);
    if (a.chosen === null) { out.push({ id: r.id, grid: size.key, ok: false, problems: a.problems }); continue; }
    const t = textureOf(a.chosen.grid);
    const colors = new Set(a.chosen.grid.rows.join("").replaceAll(".", "")).size;
    writeFileSync(`${dir}/grid/${r.id}.${size.key}.png`, artworkPng(a.chosen.grid));
    out.push({ id: r.id, grid: size.key, w: size.width, h: size.height, ok: true, colors, fidelity: a.chosen.fidelity, edge: t.edgeDensity, region: t.meanRegion });
  }
}
writeFileSync(`${dir}/grids.json`, JSON.stringify(out));
console.log(out.length, out.filter((o: any) => o.ok).length);
