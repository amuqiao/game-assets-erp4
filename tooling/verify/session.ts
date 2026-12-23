// 验收会话（ADR-0037 §3、§5）：`verify:full` 与 `pnpm perf` 共用。在已全部暂存的树上逐步执行命令，输出同时写日志，
// 结束时（通过、失败、异常、Ctrl-C 都写）合成证明 `var/verify/<kind>-<树哈希>-<时间>.json` 并在终端打印摘要。
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Layer } from "../test-layers.ts";
import { testWorkers } from "../test-workers.ts";
import type { LayerReport } from "./layer-report.ts";
import {
  buildProof,
  formatSummary,
  type LayoutCounts,
  layoutCounts,
  type ProofKind,
  proofFileName,
  pruneOld,
  type StepRecord,
} from "./proof.ts";

export const KEEP_RUNS = 20;

export interface StepSpec {
  readonly name: string;
  readonly command: string;
  readonly args: readonly string[];
  /** Vitest 调用：追加 reporter 并取分层汇总。 */
  readonly report?: "vitest" | "playwright";
}

export interface SessionSpec {
  readonly kind: ProofKind;
  readonly steps: readonly StepSpec[];
  readonly layers: readonly Layer[];
  readonly expectLayout: boolean;
}

const git = (args: readonly string[]): string => execFileSync("git", args, { encoding: "utf8" }).trim();
const stamp = (date: Date): string => date.toISOString().replaceAll(":", "-");
const commandLine = (spec: StepSpec): string => [spec.command, ...spec.args].join(" ");

/** 给 vitest 调用追加内置 reporter 与分层汇总 reporter；给 Playwright 追加 json reporter。 */
const withReporters = (spec: StepSpec): readonly string[] =>
  spec.report === "vitest"
    ? [...spec.args, "--reporter=default", "--reporter=./tooling/verify/vitest-reporter.ts"]
    : spec.report === "playwright"
      ? [...spec.args, "--reporter=line,json"]
      : spec.args;

export async function runSession(session: SessionSpec): Promise<number> {
  const label = session.kind === "full" ? "verify:full" : "perf";
  if (git(["diff", "--name-only"]) !== "" || git(["ls-files", "--others", "--exclude-standard"]) !== "") {
    process.stderr.write(`${label} checks the staged tree: stage every change (git add) first\n`);
    return 1;
  }

  const workerLimit = session.kind === "perf" ? 1 : testWorkers();
  const startedAt = new Date();
  const time = stamp(startedAt);
  mkdirSync("var/verify", { recursive: true });
  const logPath = `var/verify-${session.kind}-${time}.log`;
  const runDir = resolve(`var/verify/.run-${time}`);
  mkdirSync(runDir, { recursive: true });
  const log = createWriteStream(logPath);
  const tree = git(["write-tree"]);
  log.write(`tree ${tree}\n`);

  const records: StepRecord[] = session.steps.map((step) => ({
    name: step.name,
    command: commandLine(step),
    status: "not-run",
    exit_code: null,
    duration_ms: null,
  }));
  const reports: LayerReport[] = [];
  let layout: LayoutCounts | null = null;
  let interrupted = false;
  let exitCode = 1;
  let current: ChildProcess | null = null;
  // 子进程自成进程组：中断时整组一起停（pnpm、vitest 及其 worker），而不是只停最外层。同步 CPU 的用例不响应 SIGTERM，
  // 给 10 秒宽限后 SIGKILL。
  const killGroup = (signal: NodeJS.Signals) => {
    if (current?.pid !== undefined) process.kill(-current.pid, signal);
  };
  const onSigint = () => {
    if (interrupted) return;
    interrupted = true;
    killGroup("SIGTERM");
    setTimeout(() => killGroup("SIGKILL"), 10_000).unref();
  };
  process.once("SIGINT", onSigint);

  const run = (spec: StepSpec, reportFile: string): Promise<number> =>
    new Promise((resolveRun, reject) => {
      const args = withReporters(spec);
      log.write(`\n$ ${[spec.command, ...args].join(" ")}\n`);
      const child = spawn(spec.command, args, {
        stdio: ["ignore", "pipe", "pipe"],
        detached: true,
        env: {
          ...process.env,
          NO_COLOR: "1",
          FORCE_COLOR: "0",
          ERP4_LAYER_REPORT: reportFile,
          PLAYWRIGHT_JSON_OUTPUT_FILE: reportFile,
        },
      });
      current = child;
      child.stdout.on("data", (chunk: Buffer) => {
        process.stdout.write(chunk);
        log.write(chunk);
      });
      child.stderr.on("data", (chunk: Buffer) => {
        process.stderr.write(chunk);
        log.write(chunk);
      });
      child.on("error", reject);
      child.on("close", (code) => resolveRun(code ?? 1));
    });

  try {
    for (const [index, spec] of session.steps.entries()) {
      if (interrupted || records.some((record) => record.status === "failed")) break;
      const reportFile = resolve(runDir, `${index}-${spec.name}.json`);
      const started = Date.now();
      let code: number;
      try {
        code = await run(spec, reportFile);
      } catch (error) {
        records[index] = { ...(records[index] as StepRecord), status: "failed", note: String(error) };
        throw error;
      }
      let note: string | undefined;
      if (spec.report !== undefined) {
        if (existsSync(reportFile)) {
          const raw: unknown = JSON.parse(readFileSync(reportFile, "utf8"));
          if (spec.report === "vitest") reports.push(raw as LayerReport);
          else layout = layoutCounts(raw);
        } else if (code === 0) {
          // 退出 0 却没有数字：证明不完整，按失败处理而不是记 missing 放过。
          note = "step exited 0 but wrote no report";
        }
      }
      records[index] = {
        ...(records[index] as StepRecord),
        status: code === 0 && note === undefined ? "passed" : "failed",
        exit_code: code,
        duration_ms: Date.now() - started,
        ...(note === undefined ? {} : { note }),
      };
    }
  } finally {
    process.removeListener("SIGINT", onSigint);
    const treeChanged = git(["write-tree"]) !== tree || git(["diff", "--name-only"]) !== "";
    const proof = buildProof({
      kind: session.kind,
      workerLimit,
      tree,
      treeChanged,
      interrupted,
      startedAt,
      finishedAt: new Date(),
      log: logPath,
      steps: records,
      layers: session.layers,
      expectLayout: session.expectLayout,
      reports,
      layout,
    });
    const proofPath = `var/verify/${proofFileName(session.kind, tree, time)}`;
    writeFileSync(proofPath, `${JSON.stringify(proof, null, 2)}\n`);
    rmSync(runDir, { recursive: true, force: true });
    pruneOld("var/verify", KEEP_RUNS);
    const summary = formatSummary(proof, proofPath);
    process.stderr.write(`\n${summary}\n`);
    await new Promise<void>((done) => log.end(`\n${summary}\n`, done));
    exitCode = interrupted ? 130 : proof.verdict === "passed" ? 0 : 1;
  }
  return exitCode;
}
