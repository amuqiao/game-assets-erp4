// RS-16：CLIP ViT-B/32（q8）给原图与各尺寸网格算「认不认得出」：在 27 个主题里零样本选，记真题材名次、概率，
// 以及网格与原图的图像嵌入余弦（语义保真）。网格最近邻放大、原图与网格都按灰底补成方形，避免中心裁掉上下。
import { readFileSync, writeFileSync } from "node:fs";
import sharp from "sharp";
import { AutoProcessor, AutoTokenizer, CLIPTextModelWithProjection, CLIPVisionModelWithProjection, RawImage, env } from "@huggingface/transformers";
env.cacheDir = new URL("./cache/", import.meta.url).pathname;
const dir = process.argv[2];
const id = "Xenova/clip-vit-base-patch32";
const vision = await CLIPVisionModelWithProjection.from_pretrained(id, { dtype: "q8" });
const textModel = await CLIPTextModelWithProjection.from_pretrained(id, { dtype: "q8" });
const proc = await AutoProcessor.from_pretrained(id);
const tok = await AutoTokenizer.from_pretrained(id);
const ev = JSON.parse(readFileSync(`${dir}/evidence.json`, "utf8"));
const grids = JSON.parse(readFileSync(`${dir}/grids.json`, "utf8"));
const themes = [...new Map(ev.map((e) => [e.theme, e.subject_en])).entries()];
const norm = (v) => { const n = Math.hypot(...v); return v.map((x) => x / n); };
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
async function textEmb(prefix) {
  const t = tok(themes.map(([, en]) => `${prefix}${en}`), { padding: true, truncation: true });
  const { text_embeds } = await textModel(t);
  return text_embeds.tolist().map(norm);
}
const T = { photo: await textEmb("a picture of "), pixel: await textEmb("pixel art of ") };
async function square(buf, nearest) {
  const meta = await sharp(buf).metadata();
  const k = nearest ? Math.max(1, Math.floor(448 / Math.max(meta.width, meta.height))) : 1;
  let img = sharp(buf).ensureAlpha();
  if (nearest) img = img.resize(meta.width * k, meta.height * k, { kernel: "nearest" });
  else img = img.resize({ width: 448, height: 448, fit: "inside" });
  const r = await img.png().toBuffer();
  const m = await sharp(r).metadata();
  const side = Math.max(m.width, m.height);
  const padded = await sharp(r).flatten({ background: "#808080" }).extend({ top: Math.floor((side - m.height) / 2), bottom: Math.ceil((side - m.height) / 2), left: Math.floor((side - m.width) / 2), right: Math.ceil((side - m.width) / 2), background: "#808080" }).raw().toBuffer({ resolveWithObject: true });
  return new RawImage(new Uint8ClampedArray(padded.data), padded.info.width, padded.info.height, padded.info.channels);
}
async function imgEmb(raw) { const { image_embeds } = await vision(await proc(raw)); return norm(image_embeds.tolist()[0]); }
function judge(emb, theme) {
  const res = {};
  for (const [name, te] of Object.entries(T)) {
    const s = te.map((t) => 100 * dot(emb, t));
    const mx = Math.max(...s); const ex = s.map((x) => Math.exp(x - mx)); const z = ex.reduce((a, b) => a + b, 0);
    const i = themes.findIndex(([t]) => t === theme);
    const rank = 1 + s.filter((x) => x > s[i]).length;
    const order = s.map((x, j) => [x, j]).sort((a, b) => b[0] - a[0]);
    res[name] = { rank, p: ex[i] / z, top: themes[order[0][1]][0] };
  }
  return res;
}
const out = [];
const orig = new Map();
for (const e of ev) {
  const emb = await imgEmb(await square(readFileSync(`${dir}/img/${e.id}.png`), false));
  orig.set(e.id, emb);
  out.push({ id: e.id, theme: e.theme, grid: "original", made: e.size, ...judge(emb, e.theme) });
}
for (const g of grids) {
  if (!g.ok) continue;
  const e = ev.find((x) => x.id === g.id);
  const emb = await imgEmb(await square(readFileSync(`${dir}/grid/${g.id}.${g.grid}.png`), true));
  out.push({ ...g, theme: e.theme, made: e.size, semantic: dot(emb, orig.get(g.id)), ...judge(emb, e.theme) });
}
writeFileSync(`${dir}/clip.json`, JSON.stringify(out));
console.log(out.length);
