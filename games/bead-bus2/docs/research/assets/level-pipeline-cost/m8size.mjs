// M8 开发库按尺寸实测单关端到端（1 候选，串行，空闲）。用法：node m8size.mjs
import fs from "node:fs";
const API = "http://127.0.0.1:5401/api/games/bead-bus2";
const H = { "content-type": "application/json", "X-Client": "CLI" };
const get = async (p) => { const r = await fetch(API + p, { headers: H }); if (!r.ok) throw new Error(`${p} ${r.status} ${await r.text()}`); return r.json(); };
const jobs = await get("/jobs?type=bead_bus2.level_make&state=SUCCEEDED&page_size=100");
const bySize = new Map();
for (const j of jobs.items) {
  const a = await get(`/items/${j.params.artwork}`);
  const k = a.attributes.size;
  const list = bySize.get(k) ?? [];
  if (!list.some((x) => x.artwork === j.params.artwork) && list.length < 2) list.push({ artwork: j.params.artwork, spec: j.params.spec, title: a.title });
  bySize.set(k, list);
}
const rows = [];
for (const [size, list] of [...bySize].sort()) for (const p of list) {
  const r = await fetch(API + "/jobs", { method: "POST", headers: { ...H, "Idempotency-Key": `m8size-${p.artwork}-${p.spec}` }, body: JSON.stringify({ type: "bead_bus2.level_make", params: { artwork: p.artwork, spec: p.spec, seed: 4242, count: 1, candidates: 1 } }) });
  if (!r.ok) throw new Error(await r.text());
  const { id } = await r.json();
  let j;
  for (;;) { j = await get(`/jobs/${id}`); if (["SUCCEEDED", "FAILED", "CANCELED"].includes(j.state)) break; await new Promise((s) => setTimeout(s, 300)); }
  const row = { size, title: p.title, spec: p.spec, state: j.state, failure: j.failure?.code ?? null, e2e_s: (new Date(j.finished_at) - new Date(j.created_at)) / 1000 };
  console.log(JSON.stringify(row)); rows.push(row);
}
fs.writeFileSync(new URL("./m8size.json", import.meta.url), JSON.stringify(rows, null, 1));
