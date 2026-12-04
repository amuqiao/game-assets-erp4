// RS-17 评审报告：读 run.mjs 写出的 results.json，生成自包含的 report.html（画作原件按格内嵌，原图缩成 JPEG 缩略图）。
// 用法：node build-report.mjs <结果目录>
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const DIR = process.argv[2];
if (!DIR) {
  console.error("usage: node build-report.mjs <results-dir>");
  process.exit(2);
}
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../../..");
const pnpm = join(ROOT, "node_modules/.pnpm");
const sharpDir = readdirSync(pnpm).find((d) => d.startsWith("sharp@"));
if (!sharpDir) throw new Error("sharp not installed");
const sharp = createRequire(join(pnpm, sharpDir, "node_modules/sharp/package.json"))("sharp");

const data = JSON.parse(readFileSync(join(DIR, "results.json"), "utf8"));
const SIZE_TITLE = { s17x18: "17×18", s24x28: "24×28", s30x32: "30×32", s38x42: "38×42", s38x52: "38×52" };
const esc = (v) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const pct = (x) => `${Math.round(x * 100)}%`;

// 可读性读数：报告行的「实际」形如「第 k / n 名，概率 p%（模型）」；未测时是原因。
function readingOf(r) {
  const row = r.readability;
  if (!row) return { verdict: r.state === "SUCCEEDED" ? "无读数" : "未出图" };
  const m = String(row.actual).match(/第 (\d+) \/ (\d+) 名，概率 (\d+(?:\.\d+)?)%/);
  return m
    ? { verdict: row.verdict, rank: Number(m[1]), labels: Number(m[2]), prob: Number(m[3]) / 100 }
    : { verdict: row.verdict, reason: row.actual };
}

const rows = [];
for (const r of data.results) {
  const reading = readingOf(r);
  const art = r.png ? `data:image/png;base64,${readFileSync(join(DIR, r.png)).toString("base64")}` : null;
  const raw = r.raw
    ? `data:image/jpeg;base64,${(await sharp(join(DIR, r.raw)).resize(320, 320, { fit: "inside" }).jpeg({ quality: 78 }).toBuffer()).toString("base64")}`
    : null;
  rows.push({ ...r, reading, art, rawThumb: raw });
}

const measured = rows.filter((r) => r.reading.rank !== undefined);
const readable = measured.filter((r) => r.reading.rank === 1);
const sizes = [...new Set(rows.map((r) => r.size))].sort((a, b) => Object.keys(SIZE_TITLE).indexOf(a) - Object.keys(SIZE_TITLE).indexOf(b));
const bySize = sizes.map((size) => {
  const m = measured.filter((r) => r.size === size);
  return { size, n: m.length, ok: m.filter((r) => r.reading.rank === 1).length };
});
const imageUsd = data.image_micros / 1e6;
// 文本花费：有 token 用量折算（text_micros）就用它，否则用 run.mjs 的保守估算。
const textUsd = (data.text_micros ?? data.text_estimate_micros) / 1e6;
const textNote = data.text_micros === undefined ? "为保守估算" : "按扩写子 Job 的 token 用量与单价折算";
const themeLines = rows.filter((r) => r.theme_line).length;
const produced = rows.filter((r) => r.state === "SUCCEEDED").length;
const share = (list) => `${list.filter((r) => r.reading.rank === 1).length}/${list.length}`;
const sceneMeasured = measured.filter((r) => r.size !== "s17x18");
const objectMeasured = measured.filter((r) => r.size === "s17x18");
const finding =
  measured.length === 0
    ? "本轮没有拿到可读性读数"
    : `铺满场景 ${share(sceneMeasured)} 认得出，17×18 单物件 ${share(objectMeasured)}`;

const tone = (v) => (v === "认得出" ? "ok" : v === "存疑" ? "warn" : "na");
const cell = (r) => {
  if (!r) return `<div class="cell empty"></div>`;
  const g = r.reading;
  const label =
    g.rank !== undefined ? `第 ${g.rank}/${g.labels} · ${pct(g.prob)}` : esc(g.reason ?? (r.failure?.code || g.verdict));
  return `<figure class="cell ${tone(g.verdict)}">
  <div class="art">${r.art ? `<img src="${r.art}" alt="${esc(r.title)} ${esc(SIZE_TITLE[r.size])}">` : `<span>${esc(r.failure?.code ?? "未出图")}</span>`}</div>
  <figcaption><b class="tag">${esc(g.verdict)}</b><span>${label}</span></figcaption>
</figure>`;
};

const scenes = [...new Set(rows.filter((r) => r.size !== "s17x18").map((r) => r.title))];
const sceneSizes = sizes.filter((s) => s !== "s17x18");
const objects = rows.filter((r) => r.size === "s17x18");

const matrix = `<div class="scroll"><table class="matrix">
<thead><tr><th>场景主题</th>${sceneSizes.map((s) => `<th>${SIZE_TITLE[s]}</th>`).join("")}</tr></thead>
<tbody>${scenes
  .map(
    (t) =>
      `<tr><th scope="row">${esc(t)}</th>${sceneSizes.map((s) => `<td>${cell(rows.find((r) => r.title === t && r.size === s))}</td>`).join("")}</tr>`,
  )
  .join("")}</tbody></table></div>`;

const objectRow = `<div class="objects">${objects
  .map((r) => `<div><h4>${esc(r.title)}</h4>${cell(r)}</div>`)
  .join("")}</div>`;

const bars = bySize
  .map(
    (s) => `<div class="bar"><span class="bl">${SIZE_TITLE[s.size]}</span>
<span class="track"><span class="fill" style="width:${s.n ? (s.ok / s.n) * 100 : 0}%"></span></span>
<span class="bv">${s.ok} / ${s.n}</span></div>`,
  )
  .join("");

const detail = rows
  .map((r) => {
    const g = r.reading;
    const a = r.attributes ?? {};
    return `<tr>
<td data-l="主题">${esc(r.title)}</td><td data-l="尺寸">${esc(SIZE_TITLE[r.size])}</td>
<td data-l="原图">${r.rawThumb ? `<img class="raw" src="${r.rawThumb}" alt="">` : "—"}</td>
<td data-l="画作">${r.art ? `<img class="px" src="${r.art}" alt="">` : "—"}</td>
<td data-l="可读性"><b class="tag ${tone(g.verdict)}">${esc(g.verdict)}</b></td>
<td data-l="名次" class="num">${g.rank !== undefined ? `${g.rank} / ${g.labels}` : "—"}</td>
<td data-l="概率" class="num">${g.prob !== undefined ? pct(g.prob) : "—"}</td>
<td data-l="颜色" class="num">${esc(a.colors ?? "—")}</td>
<td data-l="保真" class="num">${a.fidelity !== undefined ? pct(a.fidelity) : "—"}</td>
<td data-l="版本" class="num">${esc(a.prompt_version ?? "—")}</td>
<td data-l="花费" class="num">${(r.cost_micros / 1e6).toFixed(3)}</td>
</tr>`;
  })
  .join("");

const html = `<title>画作可读性评审</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Outfit:wght@500;600&family=Inter:wght@400;600&display=swap" rel="stylesheet">
<style>
/* VOICE work: a review sheet for the tuning desk
   IDEA a bead-board contact sheet: every artwork pinned in its size column with a verdict stamp
   PICTURE the theme × size matrix of the real artworks, pixel-exact
   COLOUR white ground, ink, green for readable, amber for doubtful (the 标黄), grey for unmeasured, ultramarine accent
   TYPE Outfit 600 + Inter, system CJK fallback
   LAYOUT title + finding + three figures across the top; matrix full width; then bars beside notes; detail table */
:root{color-scheme:light dark;--bg:light-dark(#ffffff,#0d0e18);--ink:light-dark(#14110f,#ecebf2);--mute:light-dark(#5d5a66,#a3a1b3);--line:light-dark(#e3e1ea,#2a2b3d);--panel:light-dark(#f6f5fa,#151626);--ok:light-dark(#1f8a4c,#4cc47f);--warn:light-dark(#b07800,#f0b429);--na:light-dark(#8a8796,#6f6d80);--acc:light-dark(#1d2bd8,#8f99ff)}
:root[data-theme=light]{color-scheme:light}
:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0}
body{background:var(--bg);color:var(--ink);font:16px/1.55 Inter,"PingFang SC","Microsoft YaHei",system-ui,sans-serif;margin:0;overflow-x:clip}
.band{padding-block:clamp(24px,4vw,48px);padding-left:max(5vw,16px,env(safe-area-inset-left,0px));padding-right:max(5vw,16px,env(safe-area-inset-right,0px))}
.wrap{max-width:1240px;margin:0 auto}
h1{font:600 clamp(30px,4vw,46px)/1.08 Outfit,"PingFang SC",sans-serif;letter-spacing:-.02em;margin:0 0 10px}
h2{font:600 24px/1.2 Outfit,"PingFang SC",sans-serif;margin:0 0 14px}
h4{font-size:14px;margin:0 0 6px}
.lede{font-size:18px;max-width:62ch;margin:0;color:var(--ink)}
.head{display:grid;gap:24px;grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);align-items:end}
.figs{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
.fg{border-top:2px solid var(--ink);padding-top:8px}
.fg b{display:block;font:600 clamp(26px,3vw,36px)/1 Outfit,sans-serif;white-space:nowrap}
.fg span{font-size:13px;color:var(--mute)}
.scroll{overflow-x:auto}
.matrix{border-collapse:collapse;width:100%;min-width:560px}
.matrix th{font-size:14px;text-align:left;padding:8px;color:var(--mute);font-weight:600}
.matrix td{padding:6px;vertical-align:top;width:28%}
.cell{margin:0;border:1px solid var(--line);border-radius:6px;overflow:hidden;background:var(--panel)}
.cell .art{aspect-ratio:1;display:grid;place-items:center;background:repeating-conic-gradient(var(--panel) 0 25%,var(--bg) 0 50%) 0 0/16px 16px}
.cell .art img{width:86%;height:86%;object-fit:contain;image-rendering:pixelated}
.cell .art span{font-size:13px;color:var(--mute)}
.cell figcaption{display:flex;gap:8px;align-items:center;justify-content:space-between;padding:8px 10px;font-size:13px;border-top:3px solid var(--na)}
.cell.ok figcaption{border-top-color:var(--ok)}
.cell.warn figcaption{border-top-color:var(--warn)}
.tag{font-weight:600;white-space:nowrap}
.ok .tag,.tag.ok{color:var(--ok)}
.warn .tag,.tag.warn{color:var(--warn)}
.na .tag,.tag.na{color:var(--na)}
.objects{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-top:20px}
.two{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:40px}
.bar{display:grid;grid-template-columns:4.5em minmax(0,1fr) auto;gap:12px;align-items:center;margin:10px 0}
.track{height:14px;background:var(--panel);border-radius:3px;overflow:hidden}
.fill{display:block;height:100%;background:var(--ok)}
.bl,.bv{font-size:14px;white-space:nowrap;font-variant-numeric:tabular-nums}
ul{padding-left:1.2em;margin:0}
li{margin:6px 0}
table.detail{border-collapse:collapse;width:100%;font-size:14px}
.detail th{text-align:left;font-weight:600;color:var(--mute);border-bottom:1px solid var(--ink);padding:8px 6px;white-space:nowrap}
.detail td{border-bottom:1px solid var(--line);padding:8px 6px;vertical-align:middle}
.num{font-variant-numeric:tabular-nums;white-space:nowrap}
img.raw{width:72px;height:72px;object-fit:cover;border-radius:4px;display:block}
img.px{width:72px;height:72px;object-fit:contain;image-rendering:pixelated;display:block}
.foot{font-size:13px;color:var(--mute)}
@media(max-width:900px){.head,.two{grid-template-columns:minmax(0,1fr)}}
@media(max-width:600px){.figs{grid-template-columns:repeat(3,minmax(0,1fr))}.stack thead{display:none}.stack tr{display:grid;padding-block:10px;border-bottom:1px solid var(--line)}.stack td{display:flex;justify-content:space-between;gap:12px;border:0;padding:4px 0}.stack td::before{content:attr(data-l);color:var(--mute)}}
</style>

<section class="band"><div class="wrap head">
<div>
<h1>${esc(finding)}</h1>
<p class="lede">bead-bus2 画作提示词第 6 版（主题原文写进最终提示词）的一轮真实生图，每张用本机 CLIP 评审：真题材在 24 条标签里排第 1 记「认得出」，否则「存疑」（标黄）。评审只记录，不参与准入与挑选。</p>
</div>
<div class="figs">
<div class="fg"><b>${produced} / ${rows.length}</b><span>出图成功</span></div>
<div class="fg"><b>${readable.length} / ${measured.length}</b><span>认得出</span></div>
<div class="fg"><b>$${(imageUsd + textUsd).toFixed(2)}</b><span>花费（生图 + 文本）</span></div>
</div>
</div></section>

<section class="band" style="padding-top:0"><div class="wrap">
<h2>场景主题：出图的 ${sceneMeasured.length} 张在各尺寸都排第 1</h2>
${matrix}
<h2 style="margin-top:32px">单物件 · 17×18：${objectMeasured.filter((r) => r.reading.rank !== 1).map((r) => esc(r.title)).join("、") || "全部认得出"}${objectMeasured.some((r) => r.reading.rank !== 1) ? " 存疑" : ""}</h2>
${objectRow}
</div></section>

<section class="band" style="padding-top:0"><div class="wrap two">
<div>
<h2>各尺寸认得出的比例</h2>
${bars}
<p class="foot">对照 RS-16 §7（旧提示词、固定干扰清单）：24×28 0.58、30×32 0.74、38×52 0.87、17×18 0.92。本轮每格只有 4 张，只看方向，不下结论。</p>
</div>
<div>
<h2>怎么读这份报告</h2>
<ul>
<li>标签：「pixel art of + 主题英文描述」加 23 条通用干扰题材（苹果、猫、城堡……），与主题撞词的去掉；标签只取自主题，不取自提示词。</li>
<li>模型：Xenova/clip-vit-base-patch32（q8），本机推理、免费；名次比概率更可靠，概率在不同主题之间不可比。</li>
<li>主题行：${themeLines} / ${produced} 张报告的最终提示词里确认有「Theme, which must stay the recognizable main subject」一行。</li>
<li>局限：固定干扰清单测不出近似混淆（如雪人像幽灵）；CLIP 对极小格也认不准，读数只作调优参考。</li>
<li>花费：生图 $${imageUsd.toFixed(3)}（平台记账）；文本 $${textUsd.toFixed(3)} ${textNote}（平台暂不给文本计费）。</li>
</ul>
</div>
</div></section>

<section class="band" style="padding-top:0"><div class="wrap">
<h2>逐张明细</h2>
<div class="scroll"><table class="detail stack">
<thead><tr><th>主题</th><th>尺寸</th><th>原图</th><th>画作</th><th>可读性</th><th>名次</th><th>概率</th><th>颜色</th><th>保真</th><th>版本</th><th>生图 USD</th></tr></thead>
<tbody>${detail}</tbody></table></div>
<p class="foot">运行标记 ${esc(data.run)}；原始数据与脚本：games/bead-bus2/docs/research/assets/readability-review/。</p>
</div></section>
`;
writeFileSync(join(DIR, "report.html"), html);
console.log(`report.html written (${Math.round(html.length / 1024)} KB)`);
