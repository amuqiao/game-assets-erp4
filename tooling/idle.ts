// 开跑前等机器空下来（ADR-0037 §3、§4）：`pnpm perf` 与 `pnpm verify:full` 共用。别的程序占着 CPU 时，perf 的耗时没有
// 意义，verify:full 的 web `findBy` 与 unit 的 5 秒上限会随机超时（2026-12-04 实测：负载约 12 时三次全量各挂 1–2 个
// 互不相同、单跑都过的用例）。这是等待，不是降级：等满仍忙就失败退出，不带病跑。
import { loadavg } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";

export interface IdleGuard {
  /** 输出里的前缀，如 `perf`、`verify:full`。 */
  readonly label: string;
  /** 1 分钟平均负载的上限。 */
  readonly maxLoad: number;
  /** 最长等待。 */
  readonly maxWaitMs: number;
}

export interface IdleProbe {
  readonly load: () => number;
  readonly now: () => number;
  readonly sleep: (ms: number) => Promise<unknown>;
  readonly log: (line: string) => void;
}

const SYSTEM: IdleProbe = {
  load: () => loadavg()[0] as number,
  now: () => Date.now(),
  sleep: (ms) => sleep(ms),
  log: (line) => process.stderr.write(`${line}\n`),
};

const POLL_MS = 10_000;

/** 等到负载不超过上限，返回 true；等满仍超过就打印原因并返回 false。 */
export async function waitForIdle(guard: IdleGuard, probe: IdleProbe = SYSTEM): Promise<boolean> {
  const from = probe.now();
  for (;;) {
    const load = probe.load();
    if (load <= guard.maxLoad) return true;
    const waited = probe.now() - from;
    if (waited >= guard.maxWaitMs) {
      probe.log(
        `${guard.label}: machine not idle, 1-minute load ${load.toFixed(2)} > ${guard.maxLoad} after ${Math.round(waited / 1000)} s`,
      );
      return false;
    }
    probe.log(`${guard.label}: waiting for idle machine, 1-minute load ${load.toFixed(2)} > ${guard.maxLoad}`);
    await probe.sleep(POLL_MS);
  }
}
