// 单候选 CPU 秒门槛（B2-0014 §4，主门槛）：用户等的是一关，不是一次评估。默认配置下一个候选的 `level_build` +
// `level_measure`（与生产同一代码路径，见 support/candidate.ts）的进程 CPU 秒，按样本对照冻结门槛
// （candidate-cpu.json，与 ADR 表格一致由 unit/perf-gates.test.ts 比对）。
// 判定：开跑前等机器空闲；先测 1 次，超门槛或墙钟 / CPU 明显大于 1（被抢占）时再测 2 次，取 3 次最小值。每次评估
// 耗时（build CPU ÷ 评估次数）只打印 p50 / p95，不作门槛。
import { afterAll, describe, expect, test } from "vitest";
import { type CandidateRun, gateFile, runCandidate, waitForIdle } from "./support/candidate.ts";

/** 墙钟 / CPU 超过它视为被抢占（进程 CPU 含 GC 线程，正常略小于 1）。 */
const PREEMPTED = 1.2;
const round = (v: number, digits = 2) => Math.round(v * 10 ** digits) / 10 ** digits;

const perEvaluationMs: number[] = [];

describe("one candidate's build + measure CPU seconds within the frozen gates (B2-0014 §4)", () => {
  test.each(gateFile().samples)("$artwork", async ({ artwork, gate_cpu_s: gate }) => {
    if (gate === null) throw new Error(`${artwork}: gate not calibrated yet (B2-0014 §4)`);
    const runs: CandidateRun[] = [];
    const once = async (): Promise<CandidateRun> => {
      const load = await waitForIdle(console.info);
      const r = await runCandidate(artwork);
      runs.push(r);
      console.info(
        JSON.stringify({
          artwork,
          run: runs.length,
          load: round(load),
          cpu_s: round(r.usage.cpu_s),
          thread_cpu_s: round(r.usage.thread_cpu_s),
          wall_s: round(r.usage.wall_s),
          build_cpu_s: round(r.build.cpu_s),
          measure_cpu_s: r.measure === null ? null : round(r.measure.cpu_s),
          evaluations: r.build.result.evaluations,
          gate_cpu_s: gate,
        }),
      );
      return r;
    };
    const first = await once();
    if (first.usage.cpu_s > gate || first.usage.wall_s / first.usage.cpu_s > PREEMPTED) {
      await once();
      await once();
    }
    perEvaluationMs.push((1000 * first.build.cpu_s) / (first.build.result.evaluations as number));
    expect(new Set(runs.map((r) => r.content_sha256)).size).toBe(1);
    expect(Math.min(...runs.map((r) => r.usage.cpu_s))).toBeLessThanOrEqual(gate);
  });
});

afterAll(() => {
  const sorted = [...perEvaluationMs].sort((a, b) => a - b);
  const at = (p: number) => round(sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] as number, 1);
  if (sorted.length > 0)
    console.info(JSON.stringify({ perEvaluationCpuMs: { samples: sorted.length, p50: at(0.5), p95: at(0.95) } }));
});
