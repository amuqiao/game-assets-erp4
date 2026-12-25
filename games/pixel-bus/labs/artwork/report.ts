import type { Manifest } from "./contracts.ts";

const escapeHtml = (value: unknown) =>
  String(value).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string,
  );
const figure = (file: string, title: string) =>
  `<figure><a href="${escapeHtml(file)}"><img src="${escapeHtml(file)}" alt="${escapeHtml(title)}" loading="lazy"></a><figcaption>${escapeHtml(title)}</figcaption></figure>`;
export function renderReport(manifest: Manifest): string {
  const own = manifest.samples.filter((s) => s.source.usage === "candidate" && s.source.role === "whole");
  const ready = own.filter((s) => s.results.some((r) => r.status === "READY"));
  const references = manifest.samples.filter((s) => s.source.usage === "reference");
  const variants = own.flatMap((s) => s.results);
  const failureCount = own.filter((s) => s.error).length;
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>画作实验 ${escapeHtml(manifest.run_id)}</title>
<style>*{box-sizing:border-box}body{margin:0;background:#f5f4ee;color:#173b3d;font:15px/1.7 system-ui}header,main{max-width:1280px;margin:auto;padding:24px}h1,h2,p{margin:0 0 12px}article{overflow-wrap:anywhere}header{border-bottom:2px solid #7fb7a5}.pictures{display:flex;flex-wrap:wrap;gap:16px}figure{margin:0;flex:0 1 190px;min-width:130px}img{display:block;width:100%;height:260px;object-fit:contain;image-rendering:pixelated;background:#e2e5df}figcaption{font-weight:600}article{padding:24px 0;border-bottom:1px solid #cbd6ce}.result{padding:10px;border-left:4px solid #36836d;margin:12px 0}.FAILED,.REJECTED{border-color:#b36f28}small{color:#506967}pre{white-space:pre-wrap;overflow-wrap:anywhere}a{color:inherit}summary{cursor:pointer}table{border-collapse:collapse;width:100%}td,th{text-align:left;padding:5px;border-bottom:1px solid #ddd}@media(max-width:450px){header,main{padding:14px}figure{flex-basis:calc(50% - 8px);min-width:0}img{height:auto;aspect-ratio:38/52}}</style>
<header><h1>画作实验 ${escapeHtml(manifest.run_id)}</h1><p>${escapeHtml(manifest.size)} · ${manifest.colors} 色上限 · ${manifest.samples.length} 个来源</p><p>自有整图 ${own.length} 张，其中 ${ready.length} 张有合格结果，${failureCount} 张来源失败。参考图 ${references.length} 张，单独对照。</p><p>自有整图规整结果 · 合格 ${variants.filter((r) => r.status === "READY").length} · 拒收 ${variants.filter((r) => r.status === "REJECTED").length} · 执行失败 ${variants.filter((r) => r.status === "FAILED").length}</p><p>READY 仅表示技术准入通过，机器评分用于辅助选片。参考图只供对照。候选转入素材库后，须经人工采用才能出关。</p></header><main>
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
<details><summary>生产依据</summary><pre>${escapeHtml(JSON.stringify(s.source, null, 2))}</pre></details></article>`,
  )
  .join("")}</main></html>`;
}
