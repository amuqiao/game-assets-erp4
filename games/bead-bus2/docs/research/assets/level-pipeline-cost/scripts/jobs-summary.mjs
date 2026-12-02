// 开发库出关 Job 统计（RS-11 §2.3）：读 `erp4 job list` 导出的分页 JSON（jobs/*.json.gz），按类型统计状态、失败码、
// 候选到达率，以及子 Job 的排队（创建 → 开跑）与运行（开跑 → 结束）耗时分位。
// node jobs-summary.mjs <jobs 目录> [起始日期，默认 2026-12-01]
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

const [dir, since = "2026-12-01"] = process.argv.slice(2);
if (dir === undefined) throw new Error("usage: node jobs-summary.mjs <dir> [since]");
const load = (type) =>
  readdirSync(dir)
    .filter((f) => f.startsWith(type) && f.endsWith(".json.gz"))
    .flatMap((f) => JSON.parse(gunzipSync(readFileSync(join(dir, f))).toString("utf8")).items);
const q = (xs, p) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length === 0 ? null : s[Math.min(s.length - 1, Math.floor(p * s.length))];
};
const secs = (a, b) => (Date.parse(b) - Date.parse(a)) / 1000;
const dist = (xs) => ({ n: xs.length, p50: q(xs, 0.5), p95: q(xs, 0.95), max: xs.length ? Math.max(...xs) : null });

for (const type of ["level_make", "level_build", "level_measure"]) {
  const all = load(type);
  const states = {};
  for (const j of all) states[j.state] = (states[j.state] ?? 0) + 1;
  const failures = {};
  for (const j of all.filter((x) => x.failure !== null)) {
    const k = `${j.failure.code} ${j.created_at.slice(0, 13)}h retryable=${j.failure.retryable}`;
    failures[k] = (failures[k] ?? 0) + 1;
  }
  const done = all.filter((j) => j.started_at !== null && j.finished_at !== null);
  console.log(
    JSON.stringify({
      type,
      jobs: all.length,
      states,
      failures,
      queued_s: dist(done.map((j) => secs(j.created_at, j.started_at))),
      running_s: dist(done.map((j) => secs(j.started_at, j.finished_at))),
    }),
  );
}
const builds = load("level_build").filter((j) => j.created_at >= since);
const ok = builds.filter((j) => j.state === "SUCCEEDED");
console.log(
  JSON.stringify({
    since,
    builds: builds.length,
    succeeded: ok.length,
    built: ok.filter((j) => j.result.status === "BUILT").length,
    reached: ok.filter((j) => j.result.reached === true).length,
  }),
);
// 根 Job：端到端（创建 → 结束）与其中子 Job 的运行时间之和（单线程时近似 CPU）。
const children = [...load("level_build"), ...load("level_measure")];
const roots = load("level_make").filter((j) => j.created_at >= since && j.state === "SUCCEEDED");
const rows = roots.map((r) => {
  const own = children.filter((c) => c.root_job_id === r.id && c.started_at && c.finished_at);
  return {
    e2e: secs(r.created_at, r.finished_at),
    child_run: own.reduce((s, c) => s + secs(c.started_at, c.finished_at), 0),
    child_queue: own.reduce((s, c) => s + secs(c.created_at, c.started_at), 0),
  };
});
console.log(
  JSON.stringify({
    roots: rows.length,
    e2e_s: dist(rows.map((r) => r.e2e)),
    child_run_sum_s: dist(rows.map((r) => r.child_run)),
    child_queue_sum_s: dist(rows.map((r) => r.child_queue)),
  }),
);
