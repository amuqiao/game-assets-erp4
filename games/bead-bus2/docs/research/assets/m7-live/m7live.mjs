// M7 开发库实测：连续 level_make（1/4/8 候选）+ 一批 8×8 levels_make；统计失败分类与时延。
// 用法：node m7live.mjs <phase> [tag]   phase = single | mixed | batch | report
import fs from "node:fs";

const API = "http://127.0.0.1:5401/api/games/bead-bus2";
const H = { "content-type": "application/json", "X-Client": "CLI" };
const OUT = new URL("./m7live/", import.meta.url);
fs.mkdirSync(OUT, { recursive: true });

async function req(method, path, body) {
  const { idempotency_key, ...rest } = body ?? {};
  const headers = idempotency_key ? { ...H, "Idempotency-Key": idempotency_key } : H;
  const r = await fetch(API + path, { method, headers, body: body && JSON.stringify(rest) });
  const t = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} ${r.status} ${t.slice(0, 400)}`);
  return t ? JSON.parse(t) : null;
}
const q = (o) => "?" + new URLSearchParams(Object.entries(o).flatMap(([k, v]) => (Array.isArray(v) ? v.map((x) => [k, x]) : [[k, v]]))).toString();

async function pairs() {
  const r = await req("GET", "/jobs" + q({ type: "bead_bus2.level_make", state: "SUCCEEDED", page_size: 100 }));
  const seen = new Map();
  for (const j of r.items) seen.set(`${j.params.artwork}|${j.params.spec}`, { artwork: j.params.artwork, spec: j.params.spec });
  return [...seen.values()];
}

async function wait(id, timeoutS = 1800) {
  const t0 = Date.now();
  for (;;) {
    const j = await req("GET", `/jobs/${id}`);
    if (["SUCCEEDED", "FAILED", "CANCELED"].includes(j.state)) return j;
    if (Date.now() - t0 > timeoutS * 1000) throw new Error(`wait timeout ${id}`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

async function submitMake(p, seed, candidates, tag) {
  return req("POST", "/jobs", {
    type: "bead_bus2.level_make",
    params: { artwork: p.artwork, spec: p.spec, seed, count: 1, candidates },
    idempotency_key: `m7live-${tag}-${seed}-${candidates}-${p.artwork.slice(-6)}-${p.spec}`,
  });
}

async function tree(rootId) {
  const all = [];
  for (let page = 1; ; page++) {
    const r = await req("GET", "/jobs" + q({ root_job_id: rootId, page_size: 100, page, ...VIS }));
    all.push(...r.items);
    if (r.items.length < 100) break;
  }
  return all;
}

const VIS = JSON.parse(process.env.VIS ?? "{}");
const phase = process.argv[2];
const tag = process.argv[3] ?? "a";
const ps = await pairs();
console.log("pairs", ps.length);
const roots = [];
if (phase === "single") {
  // 空闲、单个、1 候选，串行 10 个
  for (let i = 0; i < 10; i++) {
    const j = await submitMake(ps[i % ps.length], 1000 + i, 1, tag);
    roots.push((await wait(j.id)).id);
  }
} else if (phase === "mixed") {
  // 40 个：4 候选与 8 候选交替，同时提交
  const js = [];
  for (let i = 0; i < 40; i++) js.push(await submitMake(ps[i % ps.length], 2000 + i, i % 2 ? 8 : 4, tag));
  for (const j of js) roots.push((await wait(j.id, 3600)).id);
} else if (phase === "batch") {
  const entries = Array.from({ length: 8 }, (_, i) => ({ artwork: ps[i % ps.length].artwork, spec: ps[i % ps.length].spec }));
  const j = await req("POST", "/jobs", {
    type: "bead_bus2.levels_make",
    params: { entries, seed: 77, candidates: 8, count: 1 },
    idempotency_key: `m7live-batch-${tag}`,
  });
  roots.push((await wait(j.id, 3600)).id);
}
if (roots.length) fs.writeFileSync(new URL(`${phase}-${tag}.json`, OUT), JSON.stringify(roots));

// 报告
const ms = (a, b) => (a && b ? new Date(b) - new Date(a) : null);
const pct = (xs, p) => { const s = xs.filter((x) => x !== null).sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)] : null; };
for (const f of fs.readdirSync(OUT).filter((f) => f.endsWith(".json") && !f.startsWith("report"))) {
  const ids = JSON.parse(fs.readFileSync(new URL(f, OUT)));
  const rows = [];
  for (const id of ids) rows.push(...(await tree(id)));
  const roots_ = rows.filter((r) => r.parent_job_id === null);
  const kids = rows.filter((r) => r.parent_job_id !== null);
  const fails = rows.filter((r) => r.state === "FAILED").map((r) => ({ type: r.type, code: r.failure?.code, retryable: r.failure?.retryable, detail: r.failure?.detail }));
  const rep = {
    file: f,
    roots: roots_.length,
    states: Object.fromEntries(Object.entries(Object.groupBy(rows, (r) => `${r.type}:${r.state}`)).map(([k, v]) => [k, v.length])),
    root_e2e_ms: { p50: pct(roots_.map((r) => ms(r.created_at, r.finished_at)), 50), p95: pct(roots_.map((r) => ms(r.created_at, r.finished_at)), 95), min: pct(roots_.map((r) => ms(r.created_at, r.finished_at)), 1) },
    root_run_ms_p95: pct(roots_.map((r) => ms(r.started_at, r.finished_at)), 95),
    child_queue_ms: { p50: pct(kids.map((r) => ms(r.created_at, r.started_at)), 50), p95: pct(kids.map((r) => ms(r.created_at, r.started_at)), 95) },
    fails,
    internal_retryable_nodetail: fails.filter((x) => x.code === "INTERNAL_ERROR" && x.retryable && !x.detail).length,
  };
  console.log(JSON.stringify(rep));
  fs.writeFileSync(new URL(`report-${f}`, OUT), JSON.stringify(rep, null, 1));
}
