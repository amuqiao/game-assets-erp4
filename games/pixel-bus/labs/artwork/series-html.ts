// 独立 Job 的离线对照页。审核和生产仍由 ERP4 负责，报告只展示一次采集的快照。
export interface ExperimentRow {
  round: string;
  subject: string;
  mode: string;
  code: string;
  family: string;
  title: string;
  type: string;
  version: number | null;
  fingerprint: string;
  job: string;
  state: string;
  error: string | null;
  params: Record<string, unknown>;
  refs: { name: string; url: string; use: string }[];
  cost: number | null;
  duration: number | null;
  original: string | null;
  guide?: string;
  item: null | {
    id: string;
    title: string;
    image: string;
    status: "APPROVED" | "REJECTED" | "PENDING";
    tags: string[];
    note: string | null;
    model: string;
    hit: boolean;
    colors: number;
    rowColors: number;
    outline: number;
    loss: number;
  };
}

const escapeHtml = (value: unknown) =>
  String(value).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c,
  );
const BASE = "http://127.0.0.1:5400/games/pixel-bus";
const MONEY = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 4 });
const STATUS = { APPROVED: "采用", REJECTED: "淘汰", PENDING: "待审核" } as const;
const STATE: Record<string, string> = {
  SUCCEEDED: "已完成",
  FAILED: "失败",
  CANCELED: "已取消",
  QUEUED: "排队中",
  RUNNING: "执行中",
};
const urlFor = (kind: "jobs" | "items", id: string) => `${BASE}/${kind}/${encodeURIComponent(id)}`;
const countRate = (part: number, total: number) =>
  total ? `${part} / ${total} · ${Math.round((part / total) * 100)}%` : "未评估";
const seconds = (value: number) => `${(value / 1000).toFixed(1)} 秒`;

function image(source: string, title: string, original = false): string {
  if (!/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(source))
    return `<p class="missing">图片格式无效，未显示</p>`;
  return `<figure${original ? ' class="original"' : ""}><img src="${escapeHtml(source)}" alt="${escapeHtml(title)}" loading="lazy"><figcaption>${escapeHtml(title)}</figcaption></figure>`;
}

function referenceList(refs: ExperimentRow["refs"]): string {
  if (!refs.length) return "<p>本链路未登记外部参考。</p>";
  return `<ul>${refs
    .map((ref) => {
      let allowed = false;
      try {
        const url = new URL(ref.url);
        allowed = ["https:", "http:"].includes(url.protocol) && !url.username && !url.password;
      } catch {
        allowed = false;
      }
      const name = escapeHtml(ref.name);
      const link = allowed
        ? `<a href="${escapeHtml(ref.url)}" target="_blank" rel="noopener noreferrer">${name}</a>`
        : `${name}（链接格式无效）`;
      return `<li>${link}<p>${escapeHtml(ref.use)}</p></li>`;
    })
    .join("")}</ul>`;
}

function version(row: ExperimentRow) {
  return row.version === null ? "指纹 " + escapeHtml(row.fingerprint.slice(0, 8)) : "v" + row.version;
}
function sample(row: ExperimentRow): string {
  const item = row.item;
  const status = item ? STATUS[item.status] : (STATE[row.state] ?? row.state);
  const details = {
    "Job 类型": row.type,
    "Job ID": row.job,
    代码指纹: row.fingerprint,
    输入参数: row.params,
  };
  return `<article class="sample">
<div class="sample-heading"><span class="route">${escapeHtml(row.code)} · ${escapeHtml(row.family)}</span><span class="status ${item?.status ?? "EMPTY"}">${escapeHtml(status)}</span></div>
<h3>${escapeHtml(row.title)}</h3>
<code title="单击选中完整 Job 类型">${escapeHtml(row.type)}</code>
<p class="muted">${version(row)} · ${escapeHtml(row.round)} · ${escapeHtml(row.mode)} ${typeof row.params.原图证据 === "string" ? " · " + escapeHtml(row.params.原图证据.slice(-6)) : typeof row.params.original === "string" ? " · " + escapeHtml(row.params.original.slice(-6)) : ""}</p>
${item ? image(item.image, item.title) : '<div class="missing">本次未产出画作</div>'}
${row.error ? `<p class="error" role="note">${escapeHtml(row.error)}</p>` : ""}
${item ? `<p class="review"><strong>${STATUS[item.status]}</strong>${item.tags.map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`).join("")}</p>${item.note ? `<p class="review-note">${escapeHtml(item.note)}</p>` : ""}` : ""}
<p class="cost">${row.cost === null ? "费用未知" : MONEY.format(row.cost)} · ${row.duration === null ? "耗时未记录" : seconds(row.duration)}</p>
<div class="links">${item ? `<a href="${escapeHtml(urlFor("items", item.id))}" target="_blank" rel="noopener noreferrer">审核素材</a><a href="${escapeHtml(urlFor("items", item.id))}/report" target="_blank" rel="noopener noreferrer">生产报告</a>` : ""}<a href="${escapeHtml(urlFor("jobs", row.job))}" target="_blank" rel="noopener noreferrer">任务记录</a></div>
${row.guide ? `<details><summary>查看引导用参考原画</summary>${image(row.guide, "引导用参考原画", true)}</details>` : ""}
${row.original ? `<details><summary>查看规整前原图预览</summary>${image(row.original, "规整前原图预览", true)}</details>` : ""}
${item ? `<details class="metrics"><summary>查看机器评估</summary><dl><dt>评估版本</dt><dd>${escapeHtml(item.model)}</dd><dt>画面区间</dt><dd>${item.hit ? "命中" : "未命中"}</dd><dt>色数</dt><dd>${item.colors}</dd><dt>行均色数</dt><dd>${item.rowColors.toFixed(2)}</dd><dt>轮廓覆盖</dt><dd>${(item.outline * 100).toFixed(1)}%</dd><dt>画面损失</dt><dd>${item.loss.toFixed(2)}</dd></dl></details>` : ""}
<details><summary>参考项目与借鉴方式</summary>${referenceList(row.refs)}</details>
<details><summary>输入与生产依据</summary><pre>${escapeHtml(JSON.stringify(details, null, 2))}</pre></details></article>`;
}

function statistics(rows: ExperimentRow[]): string {
  const groups = new Map<string, ExperimentRow[]>();
  for (const row of rows) {
    const key = JSON.stringify([
      row.round,
      row.code,
      row.mode,
      row.version ?? row.fingerprint,
      row.item?.model ?? null,
    ]);
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  return `<details id="statistics"><summary>实验统计与机器评估</summary><p class="muted">按轮次、输入方式、链路版本和评估版本分组。未评估的失败单列。采用率分母为已审核件数，待审核件单列。费用含失败尝试，未知费用单列。</p><div class="table-scroll" tabindex="0" role="region" aria-label="实验统计表，可横向滚动"><table><thead><tr><th>轮次 / 链路</th><th>评估版本</th><th>成图 / 尝试</th><th>机器命中 / 已评估</th><th>采用 / 已审核</th><th>待审核</th><th>已知费用</th><th>平均耗时</th></tr></thead><tbody>${[
    ...groups.values(),
  ]
    .map((group) => {
      const first = group[0];
      if (!first) throw new Error("An experiment statistics group cannot be empty");
      const items = group.flatMap((row) => (row.item ? [row.item] : []));
      const approved = items.filter((item) => item.status === "APPROVED").length;
      const reviewed = items.filter((item) => item.status !== "PENDING").length;
      const unknown = group.filter((row) => row.cost === null).length;
      const cost = group.reduce((total, row) => total + (row.cost ?? 0), 0);
      const duration = group.flatMap((row) => (row.duration === null ? [] : [row.duration]));
      return `<tr><th scope="row">${escapeHtml(first.round)}<br>${escapeHtml(first.code)} · ${version(first)}<small>${escapeHtml(first.mode)}</small></th><td>${escapeHtml(first.item?.model ?? "未评估")}</td><td>${items.length} / ${group.length}</td><td>${countRate(items.filter((item) => item.hit).length, items.length)}</td><td class="adoption">${reviewed ? countRate(approved, reviewed) : "尚未审核"}</td><td>${items.filter((item) => item.status === "PENDING").length}</td><td class="known-cost">${MONEY.format(cost)}<small>${unknown ? `另 ${unknown} 项未知` : "全部已确认"}</small></td><td>${duration.length ? seconds(duration.reduce((total, value) => total + value, 0) / duration.length) : "未记录"}<small>覆盖 ${duration.length} / ${group.length}</small></td></tr>`;
    })
    .join("")}</tbody></table></div></details>`;
}

export function seriesHtml(rows: ExperimentRow[], references: { title: string; image: string }[]): string {
  const subjects = new Map<string, ExperimentRow[]>();
  for (const row of rows) {
    const group = subjects.get(row.subject) ?? [];
    group.push(row);
    subjects.set(row.subject, group);
  }
  const items = rows.flatMap((row) => (row.item ? [row.item] : []));
  const reviewed = items.filter((item) => item.status !== "PENDING").length;
  return `<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>38×52 画作实验对照</title><style>
.sample>code{display:block;font-size:13px;overflow-wrap:anywhere;user-select:all;-webkit-user-select:all;cursor:text;color:#23554d}*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:#f5f3ee;color:#252e2b;font:15px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif}header,main,footer{max-width:1440px;margin:auto;padding:30px 24px}header{padding-top:48px;padding-bottom:12px}h1{font-size:clamp(28px,4vw,42px);letter-spacing:-.04em;margin:3px 0 12px;line-height:1.2}h2{font-size:23px;letter-spacing:-.02em;margin:0}h3{font-size:17px;line-height:1.4;margin:8px 0 3px}p{margin:8px 0}.eyebrow{font-size:12px;font-weight:700;letter-spacing:.15em;color:#5c7569}.muted,small{color:#627067}.lead{max-width:850px}.totals{display:flex;gap:28px;flex-wrap:wrap;margin:22px 0}.totals strong{font-size:26px;display:block;line-height:1.1}.totals span{font-size:13px;color:#627067}a{color:#185d48;text-underline-offset:4px}a:hover{color:#0b3529}a:focus-visible,summary:focus-visible,[tabindex]:focus-visible{outline:3px solid #287d63;outline-offset:4px}nav{display:flex;flex-wrap:wrap;gap:9px 20px;padding:14px 0;border-top:1px solid #dcded5;border-bottom:1px solid #dcded5}.subject{scroll-margin-top:20px;margin-bottom:40px}.subject-heading{display:flex;flex-wrap:wrap;align-items:baseline;gap:8px 18px;margin-bottom:16px}.samples{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,284px),1fr));gap:16px;align-items:start}.sample{min-width:0;border:1px solid #dce0d7;background:#fff;border-radius:12px;padding:16px}.sample-heading{display:flex;justify-content:space-between;align-items:center;gap:8px}.route{font-weight:700;color:#245342}.status,.tag{display:inline-block;border-radius:5px;padding:2px 7px;font-size:12px;background:#edf0ea}.APPROVED{background:#e4f3e8;color:#1f633c}.REJECTED{background:#f8e9e1;color:#8a4028}.EMPTY{background:#f8ecd8;color:#7b541c}figure{margin:16px auto 10px;max-width:304px}img{display:block;width:100%;aspect-ratio:38/52;object-fit:contain;image-rendering:pixelated;background:#eeeee9}figcaption{margin-top:7px;color:#53645a;font-size:13px;overflow-wrap:anywhere}.original img{image-rendering:auto;max-height:420px}.review{display:flex;flex-wrap:wrap;align-items:center;gap:6px}.review strong{font-size:13px}.review-note{border-left:3px solid #bacbbb;padding-left:10px;white-space:pre-wrap}.cost{font-size:13px;color:#627067}.links{display:flex;gap:14px;flex-wrap:wrap;font-size:13px;margin:12px 0}.missing{min-height:160px;display:grid;place-items:center;color:#687166;background:#f2f1ed;border:1px dashed #cdd2c8;margin:16px 0}.error{background:#fff3ec;color:#8a4028;padding:10px;white-space:pre-wrap}details{border-top:1px solid #e2e5de;margin-top:12px;padding-top:10px}summary{cursor:pointer;font-size:13px;font-weight:600;color:#375c4c}pre{font:12px/1.7 ui-monospace,monospace;white-space:pre-wrap;overflow-wrap:anywhere;max-height:420px;overflow:auto;background:#f4f5f0;padding:12px}dl{display:grid;grid-template-columns:1fr 1fr;gap:4px;font-size:13px}dt,dd{margin:0}dd{text-align:right}ul{padding-left:19px;font-size:13px;overflow-wrap:anywhere}li+li{margin-top:10px}li p{margin:2px 0;color:#647166}#statistics{background:#e9ede4;border:1px solid #d6ddd0;border-radius:12px;padding:18px;margin:10px 0 32px}#statistics>summary{font-size:16px}.table-scroll{overflow-x:auto}table{width:100%;min-width:860px;border-collapse:collapse;font-size:13px}th,td{padding:12px 9px;border-bottom:1px solid #ced7c7;text-align:left;vertical-align:top}thead th{color:#566652;white-space:nowrap}td small{display:block;font-size:11px}.reference-wall{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,160px),1fr));gap:16px;margin-top:18px}.reference-wall figure{margin:0;background:white;padding:10px;border:1px solid #dce0d7;border-radius:9px;max-width:none}#references{scroll-margin-top:20px;border-top:1px solid #d6ddd0;padding-top:26px}footer{font-size:13px;color:#627067;padding-top:0;overflow-wrap:anywhere}.empty{padding:40px 20px;text-align:center;border:1px dashed #cdd2c8;border-radius:12px}section,article,p{overflow-wrap:anywhere}@media(max-width:520px){header,main,footer{padding-left:16px;padding-right:16px}header{padding-top:26px}.totals{gap:20px}.sample{padding:14px}.subject-heading{display:block}.subject-heading p{margin-top:2px}.reference-wall{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}}@media print{body{background:white}.sample{break-inside:avoid}.samples{grid-template-columns:repeat(3,minmax(0,1fr))}nav,.links{display:none}}
</style></head><body><header><p class="eyebrow">ERP4 / PIXEL BUS / ARTWORK LAB</p><h1>38×52 画作实验对照</h1><p class="lead">同题并排展示，原图编号末六位可快速核对来源。回放只验证规整效果。先看轮廓、五官和色块，再展开机器评估。</p><div class="totals"><div><strong>${rows.length}</strong><span>生产尝试</span></div><div><strong>${items.length}</strong><span>产出画作</span></div><div><strong>${reviewed}</strong><span>已审核</span></div><div><strong>${items.filter((item) => item.status === "APPROVED").length}</strong><span>人工采用</span></div></div><nav aria-label="报告章节">${[...subjects.keys()].map((subject, index) => `<a href="#subject-${index}">${escapeHtml(subject)}</a>`).join("")}<a href="#statistics">实验统计</a><a href="#references">竞品参考</a></nav></header><main>
${rows.length ? [...subjects].map(([subject, group], index) => `<section class="subject" id="subject-${index}"><div class="subject-heading"><h2>${escapeHtml(subject)}</h2><p class="muted">${group.length} 次尝试 · 包含全部失败与待审核结果</p></div><div class="samples">${group.map(sample).join("")}</div></section>`).join("") : '<p class="empty">本轮尚无生产尝试。</p>'}
${statistics(rows)}<section id="references"><h2>竞品参考</h2><p class="muted">仅供视觉对照，未计入生产、评估和采用统计。</p>${references.length ? `<div class="reference-wall">${references.map((ref) => image(ref.image, ref.title)).join("")}</div>` : '<p class="empty">本轮未提供竞品参考。</p>'}</section></main><footer><p>本页为生成报告时的静态快照。请进入 ERP4 审核素材并记录意见，重新生成报告以更新审核结果。机器命中表示符合当前评估区间，最终采用由人工决定。</p><p>同题对照仅说明创作要求相同。规整算法对照还应核对输入原图和生产依据，保持同一原图。</p></footer></body></html>`;
}
