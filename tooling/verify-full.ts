// `pnpm verify:full`（ADR-0037 §4、§5）：已全部暂存的树上的验收——lint、类型、依赖规则、快层与重层测试、试玩器构建、
// 布局检查。逐步执行（不再套一层 `pnpm verify`），这样每步耗时可得、reporter 参数可传；不跑 perf（`pnpm perf`）。
// 输出写 var/verify-full-<时间>.log，结束时写验收证明 var/verify/full-<树哈希>-<时间>.json；运行期间树不能变。
// 开跑前等 1 分钟平均负载降到 4 以下（本机空闲常态约 3），最多等 10 分钟（tooling/idle.ts）。
import { waitForIdle } from "./idle.ts";
import { FAST_LAYERS, HEAVY_LAYERS, projectArgs } from "./test-layers.ts";
import { runSession } from "./verify/session.ts";

if (!(await waitForIdle({ label: "verify:full", maxLoad: 4, maxWaitMs: 600_000 }))) process.exit(1);
process.exit(
  await runSession({
    kind: "full",
    layers: [...FAST_LAYERS, ...HEAVY_LAYERS],
    expectLayout: true,
    steps: [
      { name: "lint", command: "pnpm", args: ["lint"] },
      { name: "typecheck", command: "pnpm", args: ["typecheck"] },
      { name: "deps", command: "pnpm", args: ["deps"] },
      {
        name: "vitest-fast",
        command: "pnpm",
        args: ["exec", "vitest", "run", ...projectArgs(FAST_LAYERS)],
        report: "vitest",
      },
      { name: "players", command: "pnpm", args: ["players:build"] },
      {
        name: "vitest-heavy",
        command: "pnpm",
        args: ["exec", "vitest", "run", ...projectArgs(HEAVY_LAYERS)],
        report: "vitest",
      },
      { name: "layout", command: "pnpm", args: ["--filter", "@erp4/web", "test:layout"], report: "playwright" },
    ],
  }),
);
