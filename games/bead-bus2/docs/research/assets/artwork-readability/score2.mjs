// RS-16 补充：合并模型 + 官方零样本 pipeline，新干扰清单（关键词去重）对照 27 主题封闭集。
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import sharp from "sharp";
import { pipeline, RawImage, env } from "@huggingface/transformers";
const dir = process.argv[2];
env.cacheDir = `${dir}/clip/cache`; env.allowRemoteModels = false;
const clf = await pipeline("zero-shot-image-classification", "Xenova/clip-vit-base-patch32", { dtype: "q8" });
const DISTRACTORS = ["a red apple","a coffee mug","an umbrella","a bicycle","a car","a cat","a dog","a bird","a fish","a house","a castle","a mountain landscape","a beach","a city skyline","a forest","a flower","a sailboat","an airplane","a train","a bridge","a tree","a cake","a teddy bear"];
const words = (s) => new Set(s.toLowerCase().match(/[a-z]{4,}/g)?.map((w) => w.replace(/s$/, "")) ?? []);
const distractorsFor = (subject) => { const w = words(subject); return DISTRACTORS.filter((d) => ![...words(d)].some((x) => w.has(x))); };
const ev = JSON.parse(readFileSync(`${dir}/evidence.json`, "utf8"));
const themes = [...new Map(ev.map((e) => [e.theme, e.subject_en])).entries()];
async function square(path) {
  const meta = await sharp(path).metadata();
  const k = Math.max(1, Math.floor(448 / Math.max(meta.width, meta.height)));
  const r = await sharp(path).resize(meta.width * k, meta.height * k, { kernel: "nearest" }).png().toBuffer();
  const side = meta.width * k > meta.height * k ? meta.width * k : meta.height * k;
  const w = meta.width * k, h = meta.height * k;
  const p = await sharp(r).flatten({ background: "#808080" }).extend({ top: Math.floor((side - h) / 2), bottom: Math.ceil((side - h) / 2), left: Math.floor((side - w) / 2), right: Math.ceil((side - w) / 2), background: "#808080" }).raw().toBuffer({ resolveWithObject: true });
  return new RawImage(new Uint8ClampedArray(p.data), p.info.width, p.info.height, p.info.channels);
}
const rankOf = (out, label) => { const t = out.find((o) => o.label === label).score; return 1 + out.filter((o) => o.score > t).length; };
const GRIDS = ["g12x13","g17x18","s17x18","s24x28","s30x32","s38x42","s38x52"];
const rows = [];
for (const e of ev) for (const g of GRIDS) {
  const f = `${dir}/grid/${e.id}.${g}.png`; if (!existsSync(f)) continue;
  const img = await square(f);
  const truth = `pixel art of ${e.subject_en}`;
  const ds = distractorsFor(e.subject_en);
  const open = await clf(img, [truth, ...ds.map((d) => `pixel art of ${d}`)], { hypothesis_template: "{}" });
  const closed = await clf(img, themes.map(([, en]) => `pixel art of ${en}`), { hypothesis_template: "{}" });
  rows.push({ id: e.id, theme: e.theme, grid: g, n: ds.length + 1, openRank: rankOf(open, truth), openP: open.find((o) => o.label === truth).score, openTop: open[0].label, closedRank: rankOf(closed, truth) });
}
writeFileSync(`${dir}/clip2.json`, JSON.stringify(rows));
for (const g of GRIDS) { const r = rows.filter((x) => x.grid === g); if (!r.length) continue;
  const f = (k) => (r.filter((x) => x[k] === 1).length / r.length).toFixed(2);
  console.log(g, "n", r.length, "open top1", f("openRank"), "closed top1", f("closedRank")); }
const dropped = themes.map(([t, en]) => `${t}:${DISTRACTORS.length - distractorsFor(en).length}`); console.log("去重条数", dropped.join(" "));
