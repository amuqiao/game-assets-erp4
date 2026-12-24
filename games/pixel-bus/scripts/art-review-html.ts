// 同卡五档实测的离线看图报告。图片和证据随 HTML 携带，可直接打开和转交。
import type { GridProfile } from "../src/server/art/review/profile.ts";
import { gridReport } from "./art-profile-html.ts";

interface Mask {
  source: string;
  reviewed: true;
  rows: string[];
}
export interface ReviewSample {
  profile?: GridProfile;
  mask?: Mask;
  round: string;
  job: string;
  chain: string;
  version: string;
  size: string;
  seed: number | null;
  title: string;
  state: string;
  failure: string | null;
  cost: number | null;
  unbilled: boolean;
  source: string | null;
  image: string | null;
  note: string | null;
  colors: number | null;
  fidelity: number | null;
  hit: boolean | null;
  readable: string | null;
  details: unknown;
}
export interface ReviewReference {
  profile?: GridProfile;
  mask?: Mask;
  name: string;
  size: string;
  image: string;
}
const escapeHtml = (value: unknown): string =>
  String(value).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string,
  );
const money = (value: number) => `$${value.toFixed(4)}`;
const percent = (value: number | null) => (value === null ? "未测" : `${(value * 100).toFixed(1)}%`);
const stateText = (state: string) =>
  ({ SUCCEEDED: "生产成功", FAILED: "生产失败", CANCELED: "已取消", RUNNING: "执行中", QUEUED: "排队中" })[state] ??
  state;
const imageSource = (value: string): string => {
  if (!/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(value))
    throw new Error("Art review images must be embedded base64 PNGs");
  return escapeHtml(value);
};
const matchAttributes = (row: Pick<ReviewSample, "round" | "size">) =>
  `data-round="${escapeHtml(row.round)}" data-size="${escapeHtml(row.size)}"`;
function figure(image: string | null, label: string, pixel: boolean) {
  return `<figure><figcaption>${label}<small>${pixel ? "游戏网格 · 最近邻放大" : "供应商原图 · 等比显示"}</small></figcaption><div class="canvas ${pixel ? "pixel" : "source"}">${image ? `<button type="button" aria-haspopup="dialog" aria-label="打开${label}完整图片"><img src="${imageSource(image)}" alt="${label}" loading="lazy"></button>` : `<p class="missing">${pixel ? "未产出游戏网格" : "没有原图证据"}</p>`}</div></figure>`;
}
function maskView(mask: Mask, image: string, p: GridProfile) {
  const overlay = mask.rows
    .map((row, y) =>
      Array.from(row, (label, x) =>
        label === "1"
          ? ""
          : `<rect x="${x}" y="${y}" width="1" height="1" fill="${label === "2" ? "#54f6ef" : "#0a0e20"}" opacity="${label === "2" ? 0.38 : 0.76}"/>`,
      ).join(""),
    )
    .join("");
  return `<details class="evidence"><summary>复核主体标注 · ${escapeHtml(mask.source)}</summary><p>暗色为背景，原色为主体，青色为识别核心。</p><svg role="img" aria-label="已复核主体标注" style="width:min(100%,240px)" shape-rendering="crispEdges" viewBox="0 0 ${p.width} ${p.height}"><image href="${imageSource(image)}" width="${p.width}" height="${p.height}" style="image-rendering:pixelated"/>${overlay}</svg></details>`;
}
function sample(row: ReviewSample, index: number, refs: GridProfile[]) {
  const status = row.state === "SUCCEEDED" ? "ok" : row.state === "FAILED" ? "bad" : "pending";
  return `<article id="attempt-${index}" class="sample" ${matchAttributes(row)} aria-labelledby="sample-${index}">
    <header class="sample-head"><div><span class="eyebrow">${escapeHtml(row.round)} · ${escapeHtml(row.size)} · 种子 ${row.seed === null ? "未记录" : escapeHtml(row.seed)}</span><h2 id="sample-${index}">${escapeHtml(row.title)}</h2></div><span class="status ${status}">${escapeHtml(stateText(row.state))}</span></header>
    <div class="sample-content"><div class="sample-info"><p class="version">${escapeHtml(row.chain)}<br>${escapeHtml(row.version)}</p>
      <dl><div><dt>颜色数</dt><dd>${row.colors === null ? "未测" : escapeHtml(row.colors)}</dd></div><div><dt>原图保真</dt><dd>${percent(row.fidelity)}</dd></div><div><dt>结构测量</dt><dd>${row.hit === null ? "未测" : row.hit ? "命中" : "未命中"}</dd></div><div><dt>题材识别</dt><dd>${row.readable === "READABLE" ? "认得出" : row.readable === "DOUBTFUL" ? "存疑" : "未测"}</dd></div><div><dt>图像费用</dt><dd>${row.unbilled ? "无图像账单" : row.cost === null ? "未确认" : money(row.cost)}</dd></div></dl>
      ${row.note ? `<div class="observation"><h3>看图结论</h3><p>${escapeHtml(row.note)}</p></div>` : ""}
      ${row.failure ? `<p class="failure">${escapeHtml(row.failure)}</p>` : ""}
    </div>${figure(row.source, "生成原图", false)}${figure(row.image, "还原结果", true)}</div>
    ${row.mask && row.image && row.profile ? maskView(row.mask, row.image, row.profile) : ""}
    ${row.profile ? gridReport(row.profile, refs) : ""}
    <details class="evidence"><summary>查看任务与完整证据</summary><p>任务 <code>${escapeHtml(row.job)}</code></p><pre>${escapeHtml(JSON.stringify(row.details, null, 2) ?? "未记录")}</pre></details>
  </article>`;
}
function statistics(rows: readonly ReviewSample[]) {
  const groups = new Map<string, ReviewSample[]>();
  for (const row of rows) {
    const key = JSON.stringify([row.round, row.chain, row.version, row.size]);
    const existing = groups.get(key);
    if (existing) existing.push(row);
    else groups.set(key, [row]);
  }
  return [...groups.values()]
    .map((group) => {
      const row = group[0] as ReviewSample;
      const measured = group.filter((r) => r.hit !== null);
      const readable = group.filter((r) => r.readable === "READABLE" || r.readable === "DOUBTFUL");
      return `<tr ${matchAttributes(row)}><th scope="row">${escapeHtml(row.round)}<small>${escapeHtml(row.chain)} · ${escapeHtml(row.version)}</small></th><td>${escapeHtml(row.size)}</td><td>${group.length}</td><td>${group.filter((r) => r.state === "SUCCEEDED").length} / ${group.length}</td><td>${measured.length ? `${measured.filter((r) => r.hit).length} / ${measured.length}` : "未测"}<small>覆盖 ${measured.length} / ${group.length}</small></td><td>${readable.length ? `${readable.filter((r) => r.readable === "READABLE").length} / ${readable.length}` : "未测"}<small>覆盖 ${readable.length} / ${group.length}</small></td></tr>`;
    })
    .join("");
}
const STYLE = `
:root{color-scheme:light;--ink:#172638;--muted:#647185;--blue:#3159b9;--line:#dce2e9;--paper:#f6f7f9}*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:var(--paper);color:var(--ink);font:15px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}main{max-width:1240px;margin:auto;padding:40px 26px 56px}a{color:var(--blue)}h1,h2,h3,p,figure{margin:0}h1{font-size:clamp(27px,4vw,43px);letter-spacing:-.04em;line-height:1.2;margin:13px 0}h2{font-size:23px;line-height:1.35;margin-top:5px}h3{font-size:14px;margin-bottom:5px}.eyebrow{font-size:12px;letter-spacing:.055em;color:var(--muted)}.lead{max-width:800px;color:#536276}.report-head{padding-bottom:23px;border-bottom:1px solid var(--line)}.report-nav{display:flex;gap:24px;margin-top:20px;font-size:14px}.totals{display:flex;gap:28px;margin-top:21px}.total b{display:block;font-size:27px;font-weight:650}.total span{font-size:12px;color:var(--muted)}.brief{margin:20px 0;padding:17px 20px;border-left:3px solid var(--blue);background:#edf1fa;white-space:pre-wrap;overflow-wrap:anywhere}.controls{display:flex;gap:15px;flex-wrap:wrap;align-items:end;padding:18px 0;position:sticky;top:0;background:#f6f7f9f5;backdrop-filter:blur(8px);z-index:2}.controls label{font-size:12px;display:grid;gap:5px;color:var(--muted)}select{font:inherit;color:var(--ink);background:white;border:1px solid #bbc6d5;border-radius:6px;padding:8px 32px 8px 10px;min-width:170px;max-width:100%}button{font:inherit;border:1px solid #bbc6d5;background:white;border-radius:6px;padding:8px 13px;cursor:pointer}button:hover,select:hover{border-color:var(--blue)}:focus-visible{outline:3px solid #527dce;outline-offset:3px}.visible-count{font-size:13px;color:var(--muted);margin:auto 0 10px auto}.sample{background:#fff;border:1px solid var(--line);border-radius:12px;overflow:hidden;margin:0 0 22px}.sample-head{padding:19px 22px;display:flex;justify-content:space-between;align-items:center;gap:14px;border-bottom:1px solid #e9edf2}.status{font-size:12px;padding:4px 9px;border-radius:4px;white-space:nowrap}.ok{color:#247457;background:#edf6f0}.bad{color:#a13a3a;background:#fff0ef}.pending{color:#805f23;background:#fff5df}.sample-content{display:grid;grid-template-columns:220px minmax(0,1fr) minmax(0,1fr);gap:22px;padding:20px 22px}.sample-info{min-width:0}.version{font:12px/1.7 ui-monospace,monospace;overflow-wrap:anywhere;color:var(--muted);padding-bottom:10px}dl{margin:0}dl div{display:flex;justify-content:space-between;gap:12px;padding:6px 0;border-bottom:1px solid #eef1f4;font-size:13px}dt{color:var(--muted)}dd{margin:0;text-align:right;font-variant-numeric:tabular-nums}.observation{margin-top:16px;font-size:14px}.observation p{white-space:pre-wrap;overflow-wrap:anywhere}.failure{margin-top:14px;padding:10px;background:#fff1ef;color:#923a33;overflow-wrap:anywhere;font-size:12px}figcaption{font-weight:600;margin-bottom:9px;font-size:14px}small{display:block;font-weight:400;font-size:11px;color:var(--muted)}.canvas{height:348px;border:1px solid #e1e4ea;background-color:#e9e6ed;background-image:linear-gradient(45deg,#f6f4f8 25%,transparent 25%),linear-gradient(-45deg,#f6f4f8 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#f6f4f8 75%),linear-gradient(-45deg,transparent 75%,#f6f4f8 75%);background-size:20px 20px;background-position:0 0,0 10px,10px -10px,-10px 0;display:flex;align-items:center;justify-content:center;border-radius:7px;overflow:hidden}.canvas button{border:0;background:none;cursor:zoom-in;display:flex;width:100%;height:100%;align-items:center;justify-content:center;padding:10px}.canvas img{object-fit:contain;display:block;max-width:100%;max-height:100%;width:100%;height:100%}.pixel img{image-rendering:pixelated}.missing{padding:20px;text-align:center;color:var(--muted);font-size:13px}.evidence{border-top:1px solid var(--line);padding:12px 22px;color:var(--muted);font-size:13px}summary{cursor:pointer;min-height:25px}details[open] summary{margin-bottom:12px}pre{font:12px/1.65 ui-monospace,monospace;white-space:pre-wrap;overflow-wrap:anywhere;background:#f5f7fa;padding:14px;color:#33465c;max-height:560px;overflow:auto}code{overflow-wrap:anywhere}.empty{border:1px dashed #aab7c9;border-radius:9px;padding:50px 20px;text-align:center;color:var(--muted)}.section-title{font-size:24px;margin:32px 0 8px}.section-note{color:var(--muted);font-size:13px;margin:0 0 17px}.table-wrap{overflow:auto;border:1px solid var(--line);border-radius:8px;background:#fff}table{border-collapse:collapse;min-width:760px;width:100%;text-align:left;font-size:13px}th,td{padding:13px 15px;border-bottom:1px solid #e8ecf1;white-space:nowrap}thead{background:#eef1f6;font-size:12px}tbody th{white-space:normal;min-width:260px}tbody tr:last-child>*{border-bottom:0}.references{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:13px}.reference{background:white;border:1px solid var(--line);border-radius:7px;padding:9px}.reference .canvas{height:230px}.reference figcaption{font-size:12px;margin:9px 0 0}.report-footer{color:var(--muted);font-size:12px;margin-top:28px}[hidden]{display:none!important}
@media(max-width:1000px){.sample-content{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}.sample-info{grid-column:1/-1;display:grid;grid-template-columns:1fr 1fr;gap:10px 25px}.version{grid-column:1/-1}.observation{margin-top:0}.failure{grid-column:1/-1}.references{grid-template-columns:repeat(4,minmax(0,1fr))}.reference .canvas{height:220px}}
@media(max-width:600px){main{padding:25px 13px}.totals{gap:23px}.total b{font-size:23px}.sample-head{padding:15px;align-items:start}.sample-content{padding:15px;gap:12px}.sample-info{display:block}.version{margin-bottom:5px}.observation{margin-top:13px}.canvas{height:245px}.canvas button{border:0;background:none;cursor:zoom-in;padding:4px}h2{font-size:21px}figcaption{font-size:13px}figcaption small{font-size:10px}.evidence{padding:12px 15px}.controls{gap:10px}.controls label{width:calc(50% - 5px)}select{min-width:0;width:100%;font-size:14px}.visible-count{margin:0 0 6px auto}.brief{padding:14px;font-size:14px}.references{grid-template-columns:repeat(2,minmax(0,1fr))}.reference .canvas{height:235px}.report-nav{gap:20px}}
#viewer{border:0;border-radius:12px;padding:10px;background:#fff;width:min(96vw,1200px)}#viewer::backdrop{background:#101724c9}#viewer .canvas{height:80vh}#viewer button{display:block;margin:0 0 8px auto;padding:6px 14px;cursor:pointer}#viewer img{cursor:zoom-out}
.overview{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:12px;margin:20px 0 32px}.overview a{display:flex;flex-direction:column;gap:4px;color:inherit;font-size:12px;text-decoration:none;min-width:0;overflow-wrap:anywhere}.overview a:hover{color:#245fbc}.overview span{display:grid;place-items:center;height:130px;border-radius:6px;background:#e9e6ed;color:#8c3947}.overview img{height:120px;max-width:100%;object-fit:contain;image-rendering:pixelated}.overview small{color:#515e76}.sample{scroll-margin-top:125px}
@media(max-width:730px){.overview{grid-template-columns:repeat(2,minmax(0,1fr))}.sample{scroll-margin-top:160px}}
@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
`;
const FILTER_SCRIPT = `
const viewer=document.getElementById('viewer'),large=viewer.querySelector('img');
document.querySelectorAll('.canvas button').forEach(button=>button.addEventListener('click',()=>{
 const img=button.querySelector('img');large.src=img.src;large.alt=img.alt;
 large.parentElement.classList.toggle('pixel',button.parentElement.classList.contains('pixel'));
 viewer.showModal();
}));
viewer.addEventListener('click',()=>viewer.close());
viewer.addEventListener('close',()=>large.removeAttribute('src'));
const form=document.getElementById('filters'),size=document.getElementById('size-filter'),round=document.getElementById('round-filter');
function filter(){const matches=e=>(!size.value||e.dataset.size===size.value)&&(!round.value||e.dataset.round===round.value);let n=0;document.querySelectorAll('article.sample').forEach(e=>{e.hidden=!matches(e);if(!e.hidden)n++});document.querySelectorAll('#statistics tbody tr,.overview a').forEach(e=>{e.hidden=!matches(e)});document.getElementById('visible-count').textContent='显示 '+n+' / '+document.querySelectorAll('article.sample').length+' 次尝试';document.getElementById('no-results').hidden=n!==0;}
form.addEventListener('change',filter);form.addEventListener('reset',()=>{size.selectedIndex=0;round.selectedIndex=0;filter()});filter();
`;
/** 报告只展示传入的实测事实，保留失败和未测分母。 */
export function renderArtReview(
  rows: readonly ReviewSample[],
  references: readonly ReviewReference[],
  summary: string,
): string {
  const choices = (values: readonly string[]) =>
    [...new Set(values)].map((value) => `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`).join("");
  const unbilled = rows.filter((r) => r.unbilled).length;
  const profiles = references.flatMap((r) => (r.profile ? [r.profile] : []));
  const images = rows.filter((r) => r.image);
  const annotated = (group: readonly (ReviewSample | ReviewReference)[]) =>
    group.filter((r) => r.mask && r.profile?.subject).length;
  const confirmed = rows.filter((row) => row.cost !== null);
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>Pixel Bus · 画作生产对照</title><style>${STYLE}</style></head><body><main>
<header class="report-head"><p class="eyebrow">ERP4 / PIXEL BUS / ART REVIEW</p><h1>五档画幅 · 原图与成图</h1><p class="lead">从生成原图到关卡网格，按画幅核对主体、轮廓、色块与裁切。每次尝试保留原始证据，方便沿结果调整生产配方。</p><div class="totals"><div class="total"><b>${rows.length}</b><span>全部尝试</span></div><div class="total"><b>${rows.filter((row) => row.state === "SUCCEEDED").length}</b><span>生产成功</span></div><div class="total"><b>${money(confirmed.reduce((sum, row) => sum + (row.cost as number), 0))}</b><span>已确认图像费 · ${rows.length - confirmed.length - unbilled} 项未确认 · ${unbilled} 项无图像账单</span></div></div><nav class="report-nav" aria-label="报告章节"><a href="#samples">实验对照</a><a href="#statistics">分组统计</a><a href="#references">竞品参考</a></nav><p class="annotation-coverage section-note">主体标注覆盖全报告的成图 ${annotated(images)}/${images.length}，参考 ${annotated(references)}/${references.length}。主体面积与轮廓分离度仅代表已标注图。</p></header>
${summary ? `<aside class="brief" aria-label="本轮评估">${escapeHtml(summary)}</aside>` : ""}
<form id="filters" class="controls" aria-label="筛选实验"><label for="size-filter">画幅<select id="size-filter"><option value="">全部画幅</option>${choices(rows.map((row) => row.size))}</select></label><label for="round-filter">轮次<select id="round-filter"><option value="">全部轮次</option>${choices(rows.map((row) => row.round))}</select></label><button type="reset">重置筛选</button><p id="visible-count" class="visible-count" role="status" aria-live="polite">显示 ${rows.length} / ${rows.length} 次尝试</p></form>
<details open><summary>成图速览 · 点击查看原图和评语</summary><div class="overview">${rows.map((r, i) => `<a ${matchAttributes(r)} href="#attempt-${i}"><span>${r.image ? `<img alt="${escapeHtml(r.title)}" src="${imageSource(r.image)}">` : escapeHtml(stateText(r.state))}</span><b>${escapeHtml(r.round)}</b><small>${escapeHtml(r.size)} · 种子 ${r.seed ?? "未记录"}</small></a>`).join("")}</div></details>
<section id="samples" aria-label="原图与还原结果对照">${rows.map((r, i) => sample(r, i, profiles)).join("")}<p id="no-results" class="empty" ${rows.length ? "hidden" : ""}>当前筛选下没有实验记录。</p></section>
<section id="statistics" aria-labelledby="statistics-title"><h2 id="statistics-title" class="section-title">分组统计</h2><p class="section-note">按轮次、工艺版本和画幅分别统计。命中与识别的分母只包含已测样本，同时展示测量覆盖率。结构命中不能替代看图判断。</p><div class="table-wrap"><table><thead><tr><th scope="col">轮次 / 工艺版本</th><th scope="col">画幅</th><th scope="col">尝试</th><th scope="col">生产成功 / 尝试</th><th scope="col">结构命中 / 已测</th><th scope="col">认得出 / 已测</th></tr></thead><tbody>${statistics(rows)}</tbody></table></div></section>
<section id="references" aria-labelledby="references-title"><h2 id="references-title" class="section-title">竞品参考</h2><p class="section-note">同尺寸的原格参考会参与逐行分布统计。不同画幅分别标示，作为当前画幅的视觉参照时请结合格数判断。</p>${references.map((ref) => (ref.mask && ref.profile ? `<h3>${escapeHtml(ref.name)}</h3>${maskView(ref.mask, ref.image, ref.profile)}${gridReport(ref.profile, profiles)}` : "")).join("")}<div class="references">${references.map((reference) => `<figure class="reference"><div class="canvas pixel"><button type="button" aria-haspopup="dialog" aria-label="打开参考图 ${escapeHtml(reference.name)}"><img src="${imageSource(reference.image)}" alt="${escapeHtml(reference.name)}" loading="lazy"></button></div><figcaption>${escapeHtml(reference.name)}<small>${escapeHtml(reference.size)}</small></figcaption></figure>`).join("")}</div>${references.length ? "" : '<p class="empty">本报告尚未附上参考图。</p>'}</section>
<p class="report-footer">ERP4 实测报告 · 图像费用以已确认记录为准。图片已嵌入，可离线打开。页面筛选不会改变实验数据。</p></main><dialog id="viewer" aria-label="放大图片"><button type="button" autofocus>关闭</button><div class="canvas"><img alt=""></div></dialog><script>${FILTER_SCRIPT}</script></body></html>`;
}
