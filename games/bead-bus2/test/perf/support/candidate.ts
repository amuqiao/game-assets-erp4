// 单候选测量（B2-0014 §4）：testset-v3 的一张画按 `regular`、种子 1、1 个候选出关，`level_build` 与 `level_measure`
// 子 Job 由 `runJob` 夹具按生产代码路径在本进程内串行执行（`ctx.compute` 的进程内版：同一线程同步调用
// `buildCandidate` / `measureCandidate`），经观察口逐个计时。perf 门槛用例、确定性快照与校准脚本共用这一份。
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { loadavg } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import type { InputItem } from "@erp4/sdk";
import { runMake } from "../../unit/support/make.ts";

const TESTSET = new URL("../../../docs/research/assets/prompt-tuning/testset-v3/", import.meta.url);
const GATES = new URL("../candidate-cpu.json", import.meta.url);

/** 门槛数据（与 B2-0014 §4 表格一致，由单元测试比对）：样本清单、出关参数与每个样本的 CPU 秒门槛。 */
export interface GateFile {
  readonly spec: string;
  readonly seed: number;
  readonly machine: string;
  readonly calibrated: string | null;
  readonly samples: readonly { readonly artwork: string; readonly gate_cpu_s: number | null }[];
}

export const gateFile = (): GateFile => JSON.parse(readFileSync(GATES, "utf8")) as GateFile;

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** testset-v3 的一张画做成画作件（与 `run-level-config.mjs` 同形）。 */
export function artworkOf(file: string): InputItem {
  const match = /^(s\d+x\d+)_(.+)\.png$/.exec(file);
  if (match === null) throw new Error(`not a testset artwork: ${file}`);
  const bytes = new Uint8Array(readFileSync(new URL(file, TESTSET)));
  return {
    item_id: `benchmark-${sha256(bytes).slice(0, 16)}`,
    product: "artwork",
    attributes: { title: match[2] as string },
    content: bytes,
    media_type: "image/png",
  };
}

export interface Usage {
  /** 进程 CPU 秒（`process.cpuUsage()`，含 GC 等辅助线程）：门槛判定用它。 */
  readonly cpu_s: number;
  /** 本线程 CPU 秒（`process.threadCpuUsage()`）。 */
  readonly thread_cpu_s: number;
  readonly wall_s: number;
}

export interface ChildRun extends Usage {
  readonly type: string;
  readonly result: Record<string, unknown>;
}

export interface CandidateRun {
  readonly artwork: string;
  /** `level_build` + `level_measure` 合计。 */
  readonly usage: Usage;
  readonly build: ChildRun;
  readonly measure: ChildRun | null;
  readonly content_sha256: string;
}

const seconds = (c: NodeJS.CpuUsage) => (c.user + c.system) / 1e6;

/**
 * 跑一个候选。`config` 是根参数 `config`（快照注入固定小上限）；不给则用默认配置（门槛与校准）。根 Job 失败照常抛出：
 * 样本在默认配置下必须能出关。
 */
export async function runCandidate(artwork: string, config?: Record<string, unknown>): Promise<CandidateRun> {
  const { spec, seed } = gateFile();
  const children: ChildRun[] = [];
  let started: { cpu: NodeJS.CpuUsage; thread: NodeJS.CpuUsage; wall: number } | null = null;
  const run = await runMake(
    { spec, seed, candidates: 1, count: 1, ...(config === undefined ? {} : { config }) },
    artworkOf(artwork),
    {
      smallStop: false,
      observe: {
        childStarted: () => {
          started = { cpu: process.cpuUsage(), thread: process.threadCpuUsage(), wall: performance.now() };
        },
        childEnded: (call, end) => {
          const at = started;
          if (at === null) throw new Error("childEnded without childStarted");
          const usage = {
            cpu_s: seconds(process.cpuUsage(at.cpu)),
            thread_cpu_s: seconds(process.threadCpuUsage(at.thread)),
            wall_s: (performance.now() - at.wall) / 1000,
          };
          started = null;
          if ("error" in end) throw end.error;
          if (end.outcome.state !== "SUCCEEDED") throw new Error(`${call.callKey}: ${end.outcome.state}`);
          const result = end.outcome.result as Record<string, unknown>;
          children.push({ type: call.type, ...usage, result });
        },
      },
    },
  );
  const build = children.find((c) => c.type === "bead_bus2.level_build");
  const measure = children.find((c) => c.type === "bead_bus2.level_measure") ?? null;
  if (build === undefined || children.length !== (measure === null ? 1 : 2))
    throw new Error(`${artwork}: expected one build and at most one measure, got ${children.map((c) => c.type)}`);
  const item = run.output.items[0];
  if (item === undefined) throw new Error(`${artwork}: no level`);
  const parts = measure === null ? [build] : [build, measure];
  const sum = (key: keyof Usage) => parts.reduce((s, c) => s + c[key], 0);
  return {
    artwork,
    usage: { cpu_s: sum("cpu_s"), thread_cpu_s: sum("thread_cpu_s"), wall_s: sum("wall_s") },
    build,
    measure,
    content_sha256: sha256(item.content.bytes),
  };
}

/** 负载守卫的上限（1 分钟平均负载）与最长等待（B2-0014 §4）。 */
export const IDLE_LOAD = 1.5;
export const IDLE_WAIT_MS = 300_000;

/**
 * 等 1 分钟负载降到 `IDLE_LOAD` 以下再测，超过 `IDLE_WAIT_MS` 抛错。这是等待，不是降级：负载下的 CPU 秒会落到能效核上
 * 膨胀，没有意义（ADR-0037 §3）。返回开测时的负载。
 */
export async function waitForIdle(log: (line: string) => void = () => {}): Promise<number> {
  const from = Date.now();
  for (;;) {
    const load = loadavg()[0] as number;
    if (load <= IDLE_LOAD) return load;
    const waited = Date.now() - from;
    if (waited >= IDLE_WAIT_MS)
      throw new Error(`machine not idle: 1-minute load ${load.toFixed(2)} > ${IDLE_LOAD} after ${waited / 1000} s`);
    log(`waiting for idle machine: 1-minute load ${load.toFixed(2)} > ${IDLE_LOAD} (${Math.round(waited / 1000)} s)`);
    await sleep(5_000);
  }
}
