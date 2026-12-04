// 拉开发库里真实生图的证据原图（>200KB 视为真实供应商；假供应商的图很小）及其主题。
import { writeFileSync } from "node:fs";
const B = "http://127.0.0.1:5401/api/games/bead-bus2";
const out = process.argv[2];
const get = async (p) => { const r = await fetch(B + p); if (!r.ok) throw new Error(`${p} ${r.status}`); return r; };
const ev = (await (await get("/image-evidence?page_size=200")).json()).items.filter((e) => e.size_bytes > 200_000);
const themes = new Map();
const rows = [];
for (const e of ev) {
  const root = await (await get(`/jobs/${e.root_job_id}`)).json();
  if (root.type !== "bead_bus2.art_generate") continue;
  const tid = root.params.theme;
  if (!themes.has(tid)) {
    const r = await fetch(`${B}/items/${tid}`);
    themes.set(tid, r.ok ? (await r.json()).attributes : null);
  }
  const t = themes.get(tid);
  if (t === null) continue; // 主题已彻底清除
  const buf = Buffer.from(await (await get(`/image-evidence/${e.id}/content`)).arrayBuffer());
  writeFileSync(`${out}/img/${e.id}.png`, buf);
  rows.push({ id: e.id, root: e.root_job_id, size: root.params.size, strategy: root.params.prompt_strategy ?? null, theme: t.title, subject_en: t.subject_en });
}
writeFileSync(`${out}/evidence.json`, JSON.stringify(rows, null, 1));
console.log(rows.length, [...new Set(rows.map((r) => r.theme))].join("、"), [...new Set(rows.map((r) => r.size))]);
