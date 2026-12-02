// Vitest 一次运行的分层汇总（ADR-0037 §5）：从官方 Reporter API 的 `TestModule` 算出每层的文件数、用例数与耗时，
// 以及每个用例、每个文件的耗时（文件耗时含环境准备、收集与钩子开销，内置 `json` reporter 没有这一项）。
// 纯函数：只依赖下面的结构类型，单元测试用伪造的模块形状喂它。

/** `TestModule` / `TestCase` 里本模块用到的那部分（官方类型的子集，真实对象可直接传入）。 */
export interface ModuleShape {
  readonly project: { readonly name: string };
  readonly relativeModuleId: string;
  diagnostic(): {
    readonly environmentSetupDuration: number;
    readonly prepareDuration: number;
    readonly collectDuration: number;
    readonly setupDuration: number;
    readonly duration: number;
  };
  readonly children: { allTests(): Iterable<CaseShape> };
}

export interface CaseShape {
  readonly fullName: string;
  result(): { readonly state: "passed" | "failed" | "skipped" | "pending" };
  diagnostic(): { readonly duration: number } | undefined;
}

export interface CaseTiming {
  readonly layer: string;
  readonly file: string;
  readonly name: string;
  readonly duration_ms: number;
}

export interface FileTiming {
  readonly layer: string;
  readonly file: string;
  readonly duration_ms: number;
}

export interface LayerCounts {
  readonly files: number;
  readonly tests: number;
  readonly passed: number;
  readonly failed: number;
  readonly skipped: number;
  /** 用例耗时合计（CPU 累计，不是墙钟；同一次调用里各层并发）。 */
  readonly duration_ms: number;
}

/** reporter 写出的文件内容：`verify-full` 把几次调用的文件合并进证明。 */
export interface LayerReport {
  readonly layers: Readonly<Record<string, LayerCounts>>;
  readonly cases: readonly CaseTiming[];
  readonly files: readonly FileTiming[];
}

const round = (ms: number): number => Math.round(ms * 10) / 10;

export function summarize(modules: Iterable<ModuleShape>): LayerReport {
  const counts = new Map<
    string,
    { files: number; tests: number; passed: number; failed: number; skipped: number; ms: number }
  >();
  const cases: CaseTiming[] = [];
  const files: FileTiming[] = [];
  for (const module of modules) {
    const layer = module.project.name;
    const file = module.relativeModuleId;
    const entry = counts.get(layer) ?? { files: 0, tests: 0, passed: 0, failed: 0, skipped: 0, ms: 0 };
    counts.set(layer, entry);
    entry.files += 1;
    for (const test of module.children.allTests()) {
      const { state } = test.result();
      // 已排入但未跑完的用例（中途终止）不算通过也不算失败，只计入用例数。
      entry.tests += 1;
      if (state === "passed") entry.passed += 1;
      else if (state === "failed") entry.failed += 1;
      else if (state === "skipped") entry.skipped += 1;
      const duration = test.diagnostic()?.duration ?? 0;
      entry.ms += duration;
      cases.push({ layer, file, name: test.fullName, duration_ms: round(duration) });
    }
    const d = module.diagnostic();
    files.push({
      layer,
      file,
      duration_ms: round(
        d.environmentSetupDuration + d.prepareDuration + d.collectDuration + d.setupDuration + d.duration,
      ),
    });
  }
  return {
    layers: Object.fromEntries(
      [...counts].map(([layer, c]) => [
        layer,
        {
          files: c.files,
          tests: c.tests,
          passed: c.passed,
          failed: c.failed,
          skipped: c.skipped,
          duration_ms: round(c.ms),
        },
      ]),
    ),
    cases,
    files,
  };
}
