import { summarizeComparison } from "./comparison.ts";
import type { Manifest } from "./contracts.ts";

const escapeHtml = (value: unknown) =>
  String(value).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string,
  );
const figure = (file: string, title: string) =>
  `<figure><a href="${escapeHtml(file)}"><img src="${escapeHtml(file)}" alt="${escapeHtml(title)}" loading="lazy"></a><figcaption>${escapeHtml(title)}</figcaption></figure>`;
const revision = (value: string) =>
  /^[0-9a-f]{40,64}$/.test(value)
    ? `<details><summary>${value.slice(0, 8)}</summary>${value}</details>`
    : escapeHtml(value);
const dollars = (amount: number) => `$${amount.toLocaleString("en-US", { maximumFractionDigits: 6 })}`;

function comparisonReport(manifest: Manifest): string {
  const summary = summarizeComparison(manifest);
  if (!summary.sources.length) return "";
  const sources = summary.sources
    .map(
      (s) =>
        `<tr><th>${escapeHtml(s.strategy)}<br>${revision(s.version)}</th><td>${s.attempts}</td><td>${s.received}</td><td>${s.failed}</td><td>${s.unfinished}</td><td>${s.unknownCosts === s.attempts ? `费用未知（${s.unknownCosts} 次）` : `${dollars(s.knownCostUsd)}${s.unknownCosts ? `<br><small>另有 ${s.unknownCosts} 次费用未知</small>` : ""}`}</td></tr>`,
    )
    .join("");
  const processors = summary.processors
    .map(
      (p) =>
        `<tr><th>${escapeHtml(p.strategy)}<br>${revision(p.sourceVersion)}</th><td>${escapeHtml(p.processor)}<br>${revision(p.processorVersion)}</td><td>${p.exactSize} / ${p.attempts}</td><td>${p.ready} / ${p.attempts}</td><td>${p.evaluated ? `${p.pictureHits} / ${p.evaluated}` : "未评估"}</td><td>${p.rejected}</td><td>${p.failed}</td><td>${p.attempts - p.evaluated}</td></tr>`,
    )
    .join("");
  const cards = summary.cards
    .map(
      (group, index) =>
        `<section class="card-comparison"><h3>对照组 ${index + 1}</h3><small>创意卡 ${escapeHtml(group.card)}</small><div class="pair-options">${group.samples.map((sample, sampleIndex) => `<section class="pair-option"><h4>候选 ${sampleIndex + 1}</h4><div class="pictures">${sample.original ? figure(sample.original.file, "原画") : "<p>来源未出图</p>"}${sample.results.map((r, resultIndex) => (r.file ? figure(r.file, `规整结果 ${resultIndex + 1}`) : `<p>规整结果 ${resultIndex + 1} 未出图</p>`)).join("")}</div><details><summary>揭示来源与结果</summary><p>${escapeHtml(sample.title)} · ${escapeHtml(sample.source.strategy)} @ ${escapeHtml(sample.source.version)}</p>${sample.error ? `<p>${escapeHtml(sample.error)}</p>` : ""}${sample.results.map((r, i) => `<p>规整结果 ${i + 1} · ${escapeHtml(r.processor)} @ ${escapeHtml(r.version)} · ${escapeHtml(r.status)}${r.error ? ` · ${escapeHtml(r.error)}` : ""}${r.evaluation ? ` · ${r.evaluation.picture_hit ? "画面命中" : "画面未命中"}` : ""}</p>`).join("")}</details></section>`).join("")}</div></section>`,
    )
    .join("");
  return `<section aria-label="同卡来源比较"><h2>同卡对照</h2><p>${summary.cards.length} 组按创意卡编号配对，先看图，再展开来源与结果。另有 ${summary.singletons} 张卡只有一次尝试，${summary.withoutCard} 次尝试未登记创意卡，均保留在汇总和逐图记录中。竞品参考和角色、背景不参与生产汇总。</p>${cards || "<p>本轮尚无同一创意卡的多份候选，不按作品名称推断配对。</p>"}<h2 id="sources">来源与费用</h2><p>每个样本计一次原画尝试与来源费用，失败仍计入，未知金额单列。历史整图任务包含文字设计等费用，本地回放没有新增模型费用。原画尝试不等于人工采用。</p><div class="table-scroll"><table><thead><tr><th>来源与版本</th><th>尝试</th><th>收到原画</th><th>来源失败</th><th>尚无规整结果</th><th>已知费用</th></tr></thead><tbody>${sources}</tbody></table></div><h2 id="processors">规整结果</h2><p>仅统计实际执行的组合。尺寸吻合和技术通过按全部规整尝试计算。没有输出尺寸的尝试不计入吻合。画面命中只统计有评估结果的尝试。</p><div class="table-scroll"><table><thead><tr><th>来源与版本</th><th>规整器与版本</th><th>尺寸吻合 / 尝试</th><th>技术通过 / 尝试</th><th>画面命中 / 已评估</th><th>技术拒收</th><th>执行失败</th><th>未评估</th></tr></thead><tbody>${processors}</tbody></table></div></section>`;
}

export function renderReport(manifest: Manifest): string {
  const own = manifest.samples.filter((s) => s.source.usage === "candidate" && s.source.role === "whole");
  const ready = own.filter((s) => s.results.some((r) => r.status === "READY"));
  const references = manifest.samples.filter((s) => s.source.usage === "reference");
  const variants = own.flatMap((s) => s.results);
  const failureCount = own.filter((s) => s.error).length;
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>画作实验 ${escapeHtml(manifest.run_id)}</title>
<style>*{box-sizing:border-box}body{margin:0;background:#f5f4ee;color:#173b3d;font:15px/1.7 system-ui}header,main{max-width:1280px;margin:auto;padding:24px}h1,h2,p{margin:0 0 12px}header,article,th,td{overflow-wrap:anywhere}a{color:#14615b}header{border-bottom:2px solid #7fb7a5}.pair-options{display:flex;flex-wrap:wrap;gap:16px;margin:12px 0 24px}.pair-option{flex:1 1 350px;min-width:0;border:1px solid #cbd6ce;padding:12px}.card-comparison{margin-bottom:24px;overflow-wrap:anywhere}.pair-option .pictures{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.pair-option figure{min-width:0}.pair-option img{height:auto;aspect-ratio:38/52}.pair-option details{margin-top:12px}.table-scroll{overflow-x:auto;max-width:100%;margin-bottom:24px}.table-scroll table{min-width:860px;width:100%;table-layout:fixed}summary{cursor:pointer;color:#14615b;font-weight:600}.table-scroll th:first-child{width:20%}#processors+ p+div th:nth-child(2){width:18%}h3,h4{margin:0 0 8px}.pictures{display:flex;flex-wrap:wrap;gap:16px}figure{margin:0;flex:0 1 190px;min-width:130px}img{display:block;width:100%;height:260px;object-fit:contain;image-rendering:pixelated;background:#e2e5df}figcaption{font-weight:600}article{padding:24px 0;border-bottom:1px solid #cbd6ce}.result{padding:10px;border-left:4px solid #36836d;margin:12px 0}.FAILED,.REJECTED{border-color:#b36f28}small{color:#506967}pre{white-space:pre-wrap;overflow-wrap:anywhere}a{color:inherit}summary{cursor:pointer}table{border-collapse:collapse;width:100%}td,th{text-align:left;padding:5px;border-bottom:1px solid #ddd}@media(max-width:450px){header,main{padding:14px}figure{flex-basis:calc(50% - 8px);min-width:0}img{height:auto;aspect-ratio:38/52}}</style>
<header><h1>画作实验 ${escapeHtml(manifest.run_id)}</h1><p>${escapeHtml(manifest.size)} · ${manifest.colors} 色上限 · ${manifest.samples.length} 个样本</p><p>自有整图 ${own.length} 张，其中 ${ready.length} 张有合格结果，${failureCount} 张来源失败。参考图 ${references.length} 张，单独对照。</p><p>自有整图规整结果 · 合格 ${variants.filter((r) => r.status === "READY").length} · 拒收 ${variants.filter((r) => r.status === "REJECTED").length} · 执行失败 ${variants.filter((r) => r.status === "FAILED").length}</p><p>READY 仅表示技术准入通过，机器评分用于辅助选片。参考图只供对照。候选转入素材库后，须经人工采用才能出关。</p><nav><a href="#sources">来源与费用</a>　<a href="#processors">规整结果</a>　<a href="#samples">逐图记录</a></nav></header><main>
${comparisonReport(manifest)}<h2 id="samples">逐图记录</h2>
${manifest.samples
  .map(
    (
      s,
    ) => `<article><h2>${escapeHtml(s.title)} · ${s.source.usage === "reference" ? "竞品参考" : "候选"} </h2><small>${escapeHtml(s.id)} · </small><small>${escapeHtml(s.source.strategy)} @ ${escapeHtml(s.source.version)} · ${escapeHtml(s.source.role)} · ${s.source.cost_usd === null ? "费用未知" : `$${s.source.cost_usd}`}</small><p>${escapeHtml(s.source.description)}</p>
${s.error ? `<pre>${escapeHtml(s.error)}</pre>` : ""}<div class="pictures">${s.original ? figure(s.original.file, "原始输出") : ""}${s.results.flatMap((r) => (r.file ? [figure(r.file, `${r.processor} · ${r.status}`)] : [])).join("")}</div>
${s.results
  .map(
    (r) =>
      `<div class="result ${r.status}"><strong>${escapeHtml(r.processor)} · ${escapeHtml(r.status)}</strong><small> @ ${escapeHtml(r.version)}</small>${r.error ? `<p>${escapeHtml(r.error)}</p>` : ""}${
        r.evaluation
          ? `<p>${escapeHtml(r.evaluation.picture_model)} · ${r.evaluation.picture_hit ? "命中" : "未命中"} · 损失 ${r.evaluation.picture_loss}</p><details><summary>机器读数</summary><table>${Object.entries(
              r.evaluation.readings,
            )
              .map(([k, v]) => `<tr><th>${escapeHtml(k)}</th><td>${escapeHtml(v === null ? "未测" : v)}</td></tr>`)
              .join("")}</table></details>`
          : ""
      }${r.status === "READY" && s.source.usage === "candidate" && s.source.role === "whole" ? `<details><summary>转入素材库 · 先预检</summary><pre>node --env-file=.env games/pixel-bus/labs/artwork/submit.ts --manifest var/scratch/games/pixel-bus/artwork-lab/${escapeHtml(manifest.run_id)}/manifest.json --sample ${escapeHtml(s.id)} --processor ${escapeHtml(r.processor)}</pre><p>在 ERP4 根目录执行。核对后追加 --submit 创建待审核画作。</p></details>` : ""}</div>`,
  )
  .join("")}
<details><summary>生产依据</summary><pre>${escapeHtml(JSON.stringify({ source: s.source, original: s.original }, null, 2))}</pre></details></article>`,
  )
  .join("")}</main></html>`;
}
