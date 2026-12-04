// 对照图：每行一个题材（一张原图），列 = 原图 + 6 个网格；格下写 CLIP 的判断（✓ 认对 / 名次）。
import { readFileSync, writeFileSync } from "node:fs";
import sharp from "sharp";
const dir = process.argv[2]; const out = process.argv[3];
const rows = JSON.parse(readFileSync(`${dir}/clip.json`, "utf8"));
const pick = JSON.parse(process.argv[4]);
const G = ["original", "g12x13", "g17x18", "s24x28", "s30x32", "s38x42", "s38x52"];
const W = 150, H = 200, LAB = 22;
const tiles = [];
let y = 0;
for (const theme of pick) {
  const o = rows.find((r) => r.theme === theme && r.grid === "original" && r.made !== "s17x18" && r.photo.rank === 1);
  G.forEach((g, x) => tiles.push({ id: o.id, g, x, y, r: rows.find((r) => r.id === o.id && r.grid === g) }));
  y++;
}
const comps = [];
for (const t of tiles) {
  const file = t.g === "original" ? `${dir}/img/${t.id}.png` : `${dir}/grid/${t.id}.${t.g}.png`;
  const img = await sharp(readFileSync(file)).resize(W, H, { fit: "contain", kernel: t.g === "original" ? "lanczos3" : "nearest", background: "#ffffff" }).png().toBuffer();
  const ok = t.r.photo.rank === 1;
  const label = `${t.g === "original" ? "原图" : t.g.slice(1)} ${ok ? "✓" : `✗ #${t.r.photo.rank}`}`;
  const svg = Buffer.from(`<svg width="${W}" height="${LAB}"><rect width="100%" height="100%" fill="${ok ? "#e6f4ea" : "#fde7e9"}"/><text x="6" y="16" font-size="14" font-family="sans-serif">${label}</text></svg>`);
  comps.push({ input: img, left: t.x * (W + 6), top: t.y * (H + LAB + 6) });
  comps.push({ input: svg, left: t.x * (W + 6), top: t.y * (H + LAB + 6) + H });
}
await sharp({ create: { width: G.length * (W + 6), height: y * (H + LAB + 6), channels: 3, background: "#ffffff" } }).composite(comps).png().toFile(out);
