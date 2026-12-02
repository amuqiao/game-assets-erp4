// `pnpm perf`（ADR-0037 §3）：只跑 perf 层（逐个文件串行，需要 Docker，独占机器测量），与 `verify:full` 同一个证明写法：
// var/verify/perf-<树哈希>-<时间>.json。perf 用例打印实测值，门槛未达标即失败。
import { PERF_LAYERS, projectArgs } from "./test-layers.ts";
import { runSession } from "./verify/session.ts";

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
