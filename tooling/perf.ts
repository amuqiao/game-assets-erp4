// `pnpm perf`（ADR-0037 §3）：只跑 perf 层（逐个文件串行，需要 Docker，独占机器测量），与 `verify:full` 同一个证明写法：
// var/verify/perf-<树哈希>-<时间>.json。perf 用例打印实测值，门槛未达标即失败。
// 负载守卫（B2-0014 §4，tooling/idle.ts）：起容器之前先等 1 分钟平均负载降到 3 以下，最多等 300 秒，超时失败退出：
// 负载下的时间没有意义，落到能效核上的 CPU 秒也会膨胀。
import { waitForIdle } from "./idle.ts";
import { PERF_LAYERS, projectArgs } from "./test-layers.ts";
import { runSession } from "./verify/session.ts";

if (!(await waitForIdle({ label: "perf", maxLoad: 3, maxWaitMs: 300_000 }))) process.exit(1);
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
