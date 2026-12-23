// 验收证明（ADR-0037 §5）：`verify:full` 与 `pnpm perf` 结束时写 `var/verify/<kind>-<树哈希>-<时间>.json`。
// 本文件只有纯函数与文件整理，不起进程：把各步骤记录、reporter 汇总与 Playwright json 合成证明，算软预算超出，
// 渲染终端摘要，保留最近 20 次。
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { type Layer, SOFT_BUDGET_MS } from "../test-layers.ts";
import type { CaseTiming, FileTiming, LayerCounts, LayerReport } from "./layer-report.ts";

export type ProofKind = "full" | "perf";

export interface StepRecord {
  readonly name: string;
  /** 完整命令行；未执行的步骤也记，便于对照。 */
  readonly command: string;
  readonly status: "passed" | "failed" | "not-run";
  readonly exit_code: number | null;
  readonly duration_ms: number | null;
  /** 步骤退出 0 但证据缺失等需要说明的情形。 */
  readonly note?: string;
}

export interface LayoutCounts {
  readonly tests: number;
  readonly failed: number;
  readonly duration_ms: number;
}

export interface SlowCase extends CaseTiming {}

export interface OverBudget extends CaseTiming {
  readonly budget_ms: number;
}

export interface Proof {
  readonly kind: ProofKind;
  /** 校验的暂存树；复核：等于 `git rev-parse HEAD^{tree}`（提交即暂存树）。 */
  readonly tree: string;
  readonly verdict: "passed" | "failed";
  /** 独立记录：运行期间树变了，失败也不可信。 */
  readonly tree_changed: boolean;
  readonly interrupted: boolean;
  readonly started_at: string;
  readonly finished_at: string;
  readonly duration_ms: number;
  readonly log: string;
  readonly steps: readonly StepRecord[];
  readonly layers: Readonly<Record<string, LayerCounts | "missing">>;
  /** 只有 full 有；步骤没跑到记 `missing`。 */
  readonly layout?: LayoutCounts | "missing";
  readonly slowest_tests: readonly SlowCase[];
  readonly worker_limit: number | string;
  /** 保留分层数据，避免数据库重测把快层热点挤出全局前十。 */
  readonly file_timings: readonly FileTiming[];
  readonly over_soft_budget: readonly OverBudget[];
}

export interface ProofInput {
  readonly workerLimit: number | string;
  readonly kind: ProofKind;
  readonly tree: string;
  readonly treeChanged: boolean;
  readonly interrupted: boolean;
  readonly startedAt: Date;
  readonly finishedAt: Date;
  readonly log: string;
  readonly steps: readonly StepRecord[];
  /** 本次期望出数字的 Vitest 层。 */
  readonly layers: readonly Layer[];
  readonly expectLayout: boolean;
  /** 各次 vitest 调用的 reporter 汇总（没跑到的调用不在其中）。 */
  readonly reports: readonly LayerReport[];
  readonly layout: LayoutCounts | null;
}

export const SLOWEST = 10;

const byDuration = <T extends { readonly duration_ms: number }>(items: readonly T[]): T[] =>
  [...items].sort((a, b) => b.duration_ms - a.duration_ms);

export function buildProof(input: ProofInput): Proof {
  const merged = new Map<string, LayerCounts>();
  for (const report of input.reports)
    for (const [layer, counts] of Object.entries(report.layers)) merged.set(layer, counts);
  const layers: Record<string, LayerCounts | "missing"> = {};
  for (const layer of input.layers) layers[layer] = merged.get(layer) ?? "missing";

  const cases = input.reports.flatMap((report) => report.cases);
  const files = input.reports.flatMap((report) => report.files);
  const over = cases.flatMap((c): OverBudget[] => {
    const budget = SOFT_BUDGET_MS[c.layer as Layer];
    return budget !== undefined && c.duration_ms > budget ? [{ ...c, budget_ms: budget }] : [];
  });
  const passed = input.steps.every((step) => step.status === "passed") && !input.treeChanged && !input.interrupted;
  return {
    kind: input.kind,
    tree: input.tree,
    verdict: passed ? "passed" : "failed",
    tree_changed: input.treeChanged,
    interrupted: input.interrupted,
    started_at: input.startedAt.toISOString(),
    finished_at: input.finishedAt.toISOString(),
    duration_ms: input.finishedAt.getTime() - input.startedAt.getTime(),
    log: input.log,
    steps: input.steps,
    layers,
    ...(input.expectLayout ? { layout: input.layout ?? "missing" } : {}),
    slowest_tests: byDuration(cases).slice(0, SLOWEST),
    worker_limit: input.workerLimit,
    file_timings: byDuration(files),
    over_soft_budget: byDuration(over),
  };
}

/** Playwright 官方 `json` reporter 的 `stats`（`PLAYWRIGHT_JSON_OUTPUT_FILE`）。 */
export function layoutCounts(raw: unknown): LayoutCounts {
  const stats = (raw as { stats?: Record<string, unknown> } | null)?.stats;
  const num = (key: string): number => {
    const value = stats?.[key];
    if (typeof value !== "number") throw new Error(`playwright json report: stats.${key} is not a number`);
    return value;
  };
  return {
    tests: num("expected") + num("unexpected") + num("flaky") + num("skipped"),
    failed: num("unexpected"),
    duration_ms: Math.round(num("duration")),
  };
}

const seconds = (ms: number | null): string => (ms === null ? "-" : `${(ms / 1000).toFixed(1)} s`);

/** 终端摘要：结论、树、各步骤、各层数字、软预算超出条数。 */
export function formatSummary(proof: Proof, proofPath: string): string {
  const lines = [
    `${proof.kind === "full" ? "verify:full" : "perf"} ${proof.verdict}${proof.interrupted ? "（被中断）" : ""}  tree ${proof.tree}  ${seconds(proof.duration_ms)}`,
  ];
  if (proof.tree_changed) lines.push("  运行期间暂存树变了：结果不可信，请重跑");
  lines.push(`  Vitest 并发上限 ${proof.worker_limit}`);
  for (const step of proof.steps) {
    const status = step.status === "not-run" ? "not-run" : `exit ${step.exit_code}`;
    lines.push(
      `  步骤 ${step.name.padEnd(12)} ${status.padEnd(8)} ${seconds(step.duration_ms)}${step.note === undefined ? "" : `  (${step.note})`}`,
    );
  }
  for (const [layer, counts] of Object.entries(proof.layers)) {
    lines.push(
      counts === "missing"
        ? `  层 ${layer.padEnd(12)} missing`
        : `  层 ${layer.padEnd(12)} ${counts.files} 文件 ${counts.tests} 用例（通过 ${counts.passed}，失败 ${counts.failed}，跳过 ${counts.skipped}）用例耗时合计 ${seconds(counts.duration_ms)}`,
    );
    const slowest = proof.file_timings.find((file) => file.layer === layer);
    if (slowest) lines.push(`    最慢文件 ${seconds(slowest.duration_ms)}  ${slowest.file}`);
  }
  if (proof.layout !== undefined)
    lines.push(
      proof.layout === "missing"
        ? "  布局 missing"
        : `  布局 ${proof.layout.tests} 用例（失败 ${proof.layout.failed}）${seconds(proof.layout.duration_ms)}`,
    );
  lines.push(`  超出软预算的用例 ${proof.over_soft_budget.length} 个`);
  lines.push(`  证明 ${proofPath}`, `  日志 ${proof.log}`);
  return lines.join("\n");
}

export const proofFileName = (kind: ProofKind, tree: string, time: string): string => `${kind}-${tree}-${time}.json`;

const PROOF_NAME = /^(full|perf)-[0-9a-f]{40}-(.+)\.json$/;

/**
 * 日志与证明成对保留最近 `keep` 次（按文件名里的时间，各 kind 分开数），更早的一起删除；
 * 日志路径取自证明里的 `log` 字段。
 */
export function pruneOld(dir: string, keep: number): string[] {
  if (!existsSync(dir)) return [];
  const entries = readdirSync(dir).flatMap((name) => {
    const match = PROOF_NAME.exec(name);
    return match === null ? [] : [{ name, kind: match[1] as ProofKind, time: match[2] as string }];
  });
  const removed: string[] = [];
  for (const kind of ["full", "perf"] as const) {
    const old = entries
      .filter((entry) => entry.kind === kind)
      .sort((a, b) => b.time.localeCompare(a.time))
      .slice(keep);
    for (const entry of old) {
      const path = join(dir, entry.name);
      const log = (JSON.parse(readFileSync(path, "utf8")) as { log?: unknown }).log;
      rmSync(path);
      removed.push(path);
      if (typeof log === "string" && existsSync(log)) {
        rmSync(log);
        removed.push(log);
      }
    }
  }
  return removed;
}
