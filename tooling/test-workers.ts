// How many test workers one vitest run may use. Default: half the cores (the pre-commit hook and verify run beside other
// work). `TEST_WORKERS` lowers it when several runs share the machine (parallel worktrees): a whole number of workers
// or a percentage of the cores. Not an `ERP4_*` name: the processes under test refuse unknown `ERP4_*` variables.
export function testWorkers(env: NodeJS.ProcessEnv = process.env): number | string {
  const raw = env.TEST_WORKERS;
  if (raw === undefined || raw === "") return "50%";
  if (/^[1-9]\d*$/.test(raw)) return Number(raw);
  if (/^([1-9]\d?|100)%$/.test(raw)) return raw;
  throw new Error(`TEST_WORKERS must be a positive whole number or a percentage like 25%, not ${JSON.stringify(raw)}`);
}
