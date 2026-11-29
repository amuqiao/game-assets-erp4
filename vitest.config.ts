import { defineConfig } from "vitest/config";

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
    // Half the cores: the pre-commit hook and verify run beside other work on the same machine.
    maxWorkers: "50%",
    projects: [
      layer("unit"),
      layer("contract"),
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
      layer("e2e", { pool: "forks", testTimeout: 120_000, hookTimeout: 180_000 }),
      "apps/web/vitest.config.ts",
    ],
  },
});
