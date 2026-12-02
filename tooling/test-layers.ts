// 测试层清单与耗时预算的唯一出处（ADR-0037 §1、§4、§6）：`verify:full`、`pnpm perf` 与根 `package.json` 的
// `test`、`test:affected`、`verify` 脚本共用这份口径；脚本与本清单一致由 `tooling/test/unit/commands-index.test.ts` 比对。

/** 快层：不需要 Docker，`pnpm test`、`pnpm verify` 跑。 */
export const FAST_LAYERS = ["contract", "unit", "http", "web"] as const;
/** 重层：需要 Docker（Testcontainers），`verify:full` 跑。 */
export const HEAVY_LAYERS = ["integration", "e2e"] as const;
/** 性能层：单列，只由 `pnpm perf` 跑（ADR-0037 §3）。 */
export const PERF_LAYERS = ["perf"] as const;

export type Layer = (typeof FAST_LAYERS)[number] | (typeof HEAVY_LAYERS)[number] | (typeof PERF_LAYERS)[number];

/** 软预算（毫秒）：单例超出不失败，只在证明里列出（ADR-0037 §6）。perf 层没有软预算，耗时目标由门槛断言表达。 */
export const SOFT_BUDGET_MS: Readonly<Partial<Record<Layer, number>>> = {
  unit: 1_000,
  http: 1_000,
  web: 1_000,
  contract: 10_000,
  integration: 20_000,
  e2e: 60_000,
};

/** `vitest run` 的 `--project` 参数。 */
export const projectArgs = (layers: readonly Layer[]): string[] => layers.flatMap((layer) => ["--project", layer]);
