import { defineConfig } from "vitest/config";
import { testWorkers } from "./tooling/test-workers.ts";

// Node test layers (ADR-0037): each package keeps its tests in test/<layer>/. `pnpm verify` runs contract, unit, http
// and web; integration, perf and e2e need Docker and run only in `pnpm verify:full`.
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
      // Performance gates: their own layer, one file at a time, run after integration (never beside it).
      layer("perf", {
        pool: "forks",
        fileParallelism: false,
        testTimeout: 120_000,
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
