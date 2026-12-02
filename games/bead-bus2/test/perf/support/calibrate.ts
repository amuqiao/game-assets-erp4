// 单候选 CPU 秒门槛的校准（B2-0014 §4）：空闲机器上对 candidate-cpu.json 的全部样本跑 3 轮（按轮次交错，每次开跑前
// 等 1 分钟负载 ≤ 1.5），门槛 = 3 轮最大值 × 该样本的离散度（最大 / 最小），向上取整到秒。
// 在仓库根运行：
//   node games/bead-bus2/test/perf/support/calibrate.ts [--rounds 3] [--out runs.jsonl] [--write]
// 标准输出逐次一行 JSON（`--out` 另存一份，已有的轮次续跑时跳过），最后打印门槛表；`--write` 把门槛写回 candidate-cpu.json 与 B2-0014 §4 的表格（二者一致由
// unit/perf-gates.test.ts 比对）。换机器或改默认配置后重新校准（AGENTS：门槛只在校准时定，修订写明依据）。
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { gateFile, runCandidate, waitForIdle } from "./candidate.ts";

let rounds = 3;
let out: string | undefined;
let write = false;
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--write") write = true;
  else if (a === "--rounds" || a === "--out") {
    const value = args[++i];
    if (value === undefined) throw new Error(`${a} needs a value`);
    if (a === "--rounds") rounds = Number(value);
    else out = value;
  } else throw new Error(`unknown argument ${a}`);
}
if (!Number.isSafeInteger(rounds) || rounds < 2) throw new Error("--rounds must be an integer ≥ 2");

const gates = gateFile();
const cpu = new Map<string, number[]>(gates.samples.map((s) => [s.artwork, []]));
// 续跑：`--out` 文件已有的 (轮次, 样本) 不再跑（负载守卫超时退出后接着校准）。
const done = new Set<string>();
if (out !== undefined && existsSync(out))
  for (const line of readFileSync(out, "utf8").split("\n").filter(Boolean)) {
    const row = JSON.parse(line) as { round: number; artwork: string; cpu_s: number };
    const xs = cpu.get(row.artwork);
    if (xs === undefined) throw new Error(`${out}: unknown sample ${row.artwork}`);
    xs.push(row.cpu_s);
    done.add(`${row.round} ${row.artwork}`);
  }
for (let round = 1; round <= rounds; round++) {
  for (const { artwork } of gates.samples) {
    if (done.has(`${round} ${artwork}`)) continue;
    const load = await waitForIdle((line) => console.error(line));
    const r = await runCandidate(artwork);
    cpu.get(artwork)?.push(r.usage.cpu_s);
    const row = JSON.stringify({
      round,
      artwork,
      load,
      ...r.usage,
      build_cpu_s: r.build.cpu_s,
      measure_cpu_s: r.measure?.cpu_s ?? null,
      evaluations: r.build.result.evaluations,
      content_sha256: r.content_sha256,
    });
    console.log(row);
    if (out !== undefined) appendFileSync(out, `${row}\n`);
  }
}

const label = (artwork: string) => {
  const m = /^s(\d+)x(\d+)_(.+)\.png$/.exec(artwork);
  if (m === null) throw new Error(artwork);
  return `${m[1]}×${m[2]} / ${m[3]}`;
};
const table = gates.samples.map(({ artwork }) => {
  const xs = cpu.get(artwork) as number[];
  const max = Math.max(...xs);
  const min = Math.min(...xs);
  return { artwork, min, max, dispersion: max / min, gate: Math.ceil(max * (max / min)) };
});
console.log(JSON.stringify({ calibration: table }));
for (const t of table)
  console.log(
    `| ${label(t.artwork)} | ${t.gate} |   max ${t.max.toFixed(2)} s, min ${t.min.toFixed(2)} s, ×${t.dispersion.toFixed(3)}`,
  );

if (write) {
  const now = new Date();
  const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((v) => String(v).padStart(2, "0")).join("-");
  const data = {
    ...gates,
    calibrated: day,
    samples: table.map((t) => ({ artwork: t.artwork, gate_cpu_s: t.gate })),
  };
  writeFileSync(new URL("../candidate-cpu.json", import.meta.url), `${JSON.stringify(data, null, 2)}\n`);
  const adrUrl = new URL("../../../docs/adr/0014-testsets-benchmark-calibration.md", import.meta.url);
  let adr = readFileSync(adrUrl, "utf8");
  for (const t of table) {
    const row = new RegExp(`^\\| ${label(t.artwork)} \\| [^|]* \\|$`, "m");
    if (!row.test(adr)) throw new Error(`B2-0014 §4 has no row for ${label(t.artwork)}`);
    adr = adr.replace(row, `| ${label(t.artwork)} | ${t.gate} |`);
  }
  writeFileSync(adrUrl, adr);
  console.error("wrote candidate-cpu.json and the B2-0014 §4 table");
}
