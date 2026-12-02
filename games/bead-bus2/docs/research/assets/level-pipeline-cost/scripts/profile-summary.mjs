// CPU profile 摘要：自身时间与包含时间的前若干个函数（按 函数名 文件:行 聚合）。
// node profile-summary.mjs <x.cpuprofile | x.cpuprofile.gz>
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

const file = process.argv[2];
if (file === undefined) throw new Error("usage: node profile-summary.mjs <profile>");
const raw = readFileSync(file);
const p = JSON.parse((file.endsWith(".gz") ? gunzipSync(raw) : raw).toString("utf8"));
const nodes = new Map(p.nodes.map((n) => [n.id, n]));
const self = new Map();
const dt = p.timeDeltas;
let total = 0;
p.samples.forEach((id, i) => {
  const d = dt[i];
  total += d;
  self.set(id, (self.get(id) || 0) + d);
});
const key = (n) =>
  `${n.callFrame.functionName || "(anon)"} ${n.callFrame.url.split("/").slice(-2).join("/")}:${n.callFrame.lineNumber + 1}`;
const agg = new Map();
for (const [id, t] of self) {
  const k = key(nodes.get(id));
  agg.set(k, (agg.get(k) || 0) + t);
}
const parent = new Map();
for (const n of p.nodes) for (const c of n.children || []) parent.set(c, n.id);
const incl = new Map();
for (const [id, t] of self) {
  const seen = new Set();
  let c = id;
  while (c !== undefined) {
    const k = key(nodes.get(c));
    if (!seen.has(k)) {
      seen.add(k);
      incl.set(k, (incl.get(k) || 0) + t);
    }
    c = parent.get(c);
  }
}
console.log("total ms", (total / 1000).toFixed(0));
console.log("SELF");
[...agg]
  .sort((a, b) => b[1] - a[1])
  .slice(0, 16)
  .forEach(([k, t]) => console.log(`${((100 * t) / total).toFixed(1)}%`, k));
console.log("INCL");
[...incl]
  .filter(([k]) => !k.startsWith("("))
  .sort((a, b) => b[1] - a[1])
  .slice(0, 28)
  .forEach(([k, t]) => console.log(`${((100 * t) / total).toFixed(1)}%`, k));
