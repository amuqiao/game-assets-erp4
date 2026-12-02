// 最小 Vitest reporter（官方 Reporter API，ADR-0037 §5）：运行结束时把分层汇总写成 json，路径取环境变量
// `ERP4_LAYER_REPORT`（reporter 只能由命令行按路径指定，带不了选项）。与内置 reporter 并用：
// `vitest run --reporter=default --reporter=./tooling/verify/vitest-reporter.ts`。
import { writeFileSync } from "node:fs";
import type { Reporter, TestModule } from "vitest/node";
import { summarize } from "./layer-report.ts";

export default class LayerReporter implements Reporter {
  readonly #path: string;

  constructor() {
    const path = process.env.ERP4_LAYER_REPORT;
    if (path === undefined || path === "") throw new Error("ERP4_LAYER_REPORT must name the file the reporter writes");
    this.#path = path;
  }

  onTestRunEnd(testModules: ReadonlyArray<TestModule>): void {
    writeFileSync(this.#path, JSON.stringify(summarize(testModules)));
  }
}
