import { defineConfig } from "vitest/config";
import { testWorkers } from "./tooling/test-workers.ts";

// Node 测试分层（ADR-0037）：各包的测试放在 test/<层>/。`pnpm verify` 跑 contract、unit、http、web；integration 与
// e2e 需要 Docker，由 `pnpm verify:full` 跑；perf 也需要 Docker，只由 `pnpm perf` 跑。层清单在 tooling/test-layers.ts。
const layer = (name: string, extra: Record<string, unknown> = {}) => ({
  extends: true as const,
  test: {
    name,
    include: [`{apps,packages,modules,games,tooling}/**/test/${name}/**/*.test.ts`],
    exclude: ["**/node_modules/**", "apps/web/**"],
    // Pinned so no test depends on the machine's zone.
    env: { TZ: "Asia/Shanghai" },
    ...extra,
  },
});

export default defineConfig({
  test: {
    // Half the cores by default; `TEST_WORKERS` lowers it when parallel worktrees share the machine.
    maxWorkers: testWorkers(),
    projects: [
      layer("unit"),
      // Contract tests assemble the whole app and run openapi-typescript (about 2.5 s now, growing with the contract,
      // 3x under a parallel typecheck): their budget is the generation's cost, not a performance assertion.
      layer("contract", { testTimeout: 30_000 }),
      layer("http"),
      // One PostgreSQL and one MinIO per run (Testcontainers); each test file makes its own database and bucket.
      layer("integration", {
        pool: "forks",
        testTimeout: 60_000,
        hookTimeout: 180_000,
        globalSetup: ["packages/testkit/src/global-setup.ts"],
      }),
      // 性能门槛（`pnpm perf`）：单独一层，逐个文件串行，独占机器。超时只防挂死（求解器 perf 一组是同步 CPU，要几分钟）；
      // 耗时目标由用例里的门槛断言表达（ADR-0037 §1、§3）。
      layer("perf", {
        pool: "forks",
        fileParallelism: false,
        testTimeout: 600_000,
        hookTimeout: 180_000,
        globalSetup: ["packages/testkit/src/global-setup.ts"],
      }),
      // The real api and worker processes on the same shared containers (their own database and bucket per file).
      layer("e2e", {
        pool: "forks",
        testTimeout: 120_000,
        hookTimeout: 180_000,
        globalSetup: ["packages/testkit/src/global-setup.ts"],
      }),
      "apps/web/vitest.config.ts",
    ],
  },
});
