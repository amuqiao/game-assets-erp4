// 改前 / 改后同配置出关的逐例对照（RS-11 §6）：两组 run-level-config.mjs 的 JSON 行（可 gzip），按 (画作, 规格, 种子,
// 参数) 配对，比较产件的 content_sha256 与报告哈希，汇总 CPU。任何一例不一致即退出码 1。
//   node compare-runs.mjs --before a.jsonl[.gz] [b.jsonl…] --after c.jsonl[.gz] [d.jsonl…]
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

const args = process.argv.slice(2);
const files = { before: [], after: [] };
let side = null;
for (const a of args) {
  if (a === "--before" || a === "--after") side = a.slice(2);
  else if (side === null) throw new Error(`unexpected ${a}`);
  else files[side].push(a);
}
if (files.before.length === 0 || files.after.length === 0) throw new Error("need --before and --after files");
const read = (paths) =>
  paths.flatMap((p) => {
    const raw = readFileSync(p);
    return (p.endsWith(".gz") ? gunzipSync(raw) : raw)
      .toString("utf8")
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l));
  });
const key = (r) => JSON.stringify([r.artwork, r.spec, r.seed, r.params]);
const before = new Map(read(files.before).map((r) => [key(r), r]));
const after = new Map(read(files.after).map((r) => [key(r), r]));
let mismatches = 0;
let cpuBefore = 0;
let cpuAfter = 0;
console.log("| 画作 | 规格 | 种子 | 候选 | 产件 content_sha256（前 12 位） | 一致 | CPU 前 / 后（s） |");
console.log("| --- | --- | --- | --- | --- | --- | --- |");
for (const [k, b] of before) {
  const a = after.get(k);
  if (a === undefined) throw new Error(`no after run for ${k}`);
  const sig = (r) => JSON.stringify([r.state, r.failure, r.output.map((o) => [o.content_sha256, o.report_sha256])]);
  const same = sig(a) === sig(b);
  if (!same) mismatches++;
  cpuBefore += b.cpu_ms / 1000;
  cpuAfter += a.cpu_ms / 1000;
  console.log(
    `| ${b.artwork.replace(/\.png$/, "")} | ${b.spec} | ${b.seed} | ${b.params.candidates} | ${b.output.map((o) => o.content_sha256.slice(0, 12)).join(", ") || b.failure?.code} | ${same ? "是" : "**否**"} | ${(b.cpu_ms / 1000).toFixed(1)} / ${(a.cpu_ms / 1000).toFixed(1)} |`,
  );
}
if (after.size !== before.size) throw new Error(`run count differs: ${before.size} vs ${after.size}`);
console.log(
  `\n${before.size} 例，不一致 ${mismatches} 例；CPU 合计 ${cpuBefore.toFixed(1)} s → ${cpuAfter.toFixed(1)} s（${((cpuAfter / cpuBefore) * 100).toFixed(1)}%）`,
);
process.exit(mismatches === 0 ? 0 : 1);
