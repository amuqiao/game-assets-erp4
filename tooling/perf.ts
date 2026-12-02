// `pnpm perf`（ADR-0037 §3）：只跑 perf 层（逐个文件串行，需要 Docker，独占机器测量），与 `verify:full` 同一个证明写法：
// var/verify/perf-<树哈希>-<时间>.json。perf 用例打印实测值，门槛未达标即失败。
// 负载守卫（B2-0014 §4）：起容器之前先等 1 分钟平均负载降到 1.5 以下，最多等 300 秒，超时失败退出。这是等待，不是
// 降级：负载下的时间没有意义，落到能效核上的 CPU 秒也会膨胀。
import { loadavg } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { PERF_LAYERS, projectArgs } from "./test-layers.ts";
import { runSession } from "./verify/session.ts";

const IDLE_LOAD = 1.5;
const IDLE_WAIT_MS = 300_000;

async function waitForIdle(): Promise<boolean> {
  const from = Date.now();
  for (;;) {
    const load = loadavg()[0] as number;
    if (load <= IDLE_LOAD) return true;
    const waited = Date.now() - from;
    if (waited >= IDLE_WAIT_MS) {
      process.stderr.write(`perf: machine not idle, 1-minute load ${load.toFixed(2)} > ${IDLE_LOAD} after 300 s\n`);
      return false;
    }
    process.stderr.write(`perf: waiting for idle machine, 1-minute load ${load.toFixed(2)} > ${IDLE_LOAD}\n`);
    await sleep(10_000);
  }
}

if (!(await waitForIdle())) process.exit(1);
process.exit(
  await runSession({
    kind: "perf",
    layers: [...PERF_LAYERS],
    expectLayout: false,
    steps: [
      {
        name: "vitest-perf",
        command: "pnpm",
        args: ["exec", "vitest", "run", ...projectArgs(PERF_LAYERS)],
        report: "vitest",
      },
    ],
  }),
);
