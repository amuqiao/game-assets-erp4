// The worker's health samples (ADR-0014 §8, M7): what the connection-pool question needs as evidence. The pool's waiting
// count is sampled every 100 ms (a wait is short, a once-a-minute reading would miss it) and the event-loop delay comes
// from `monitorEventLoopDelay`; the minute heartbeat reads both and starts a new window.
import { monitorEventLoopDelay } from "node:perf_hooks";
import type pg from "pg";

export interface WorkerHealth {
  /** Connections of the pool: all, idle, and requests waiting for one right now. */
  readonly pool: { readonly total: number; readonly idle: number; readonly waiting: number };
  /** The most requests that waited for a connection at once during the window. */
  readonly pool_waiting_max: number;
  /** Event-loop delay in the window: a blocked loop delays every timer and every connection's replies. */
  readonly event_loop_ms: { readonly p99: number; readonly max: number };
}

export interface HealthSampler {
  /** The window's readings; starts the next window. */
  take(): WorkerHealth;
  stop(): void;
}

const SAMPLE_MS = 100;
const NS_PER_MS = 1_000_000;

export function startHealthSampler(pool: pg.Pool): HealthSampler {
  const loop = monitorEventLoopDelay({ resolution: 10 });
  loop.enable();
  let waitingMax = 0;
  const timer = setInterval(() => {
    waitingMax = Math.max(waitingMax, pool.waitingCount);
  }, SAMPLE_MS);
  timer.unref();
  return {
    take() {
      const health: WorkerHealth = {
        pool: { total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount },
        pool_waiting_max: Math.max(waitingMax, pool.waitingCount),
        event_loop_ms: {
          p99: loop.count === 0 ? 0 : Math.round((loop.percentile(99) / NS_PER_MS) * 10) / 10,
          max: loop.count === 0 ? 0 : Math.round((loop.max / NS_PER_MS) * 10) / 10,
        },
      };
      loop.reset();
      waitingMax = 0;
      return health;
    },
    stop() {
      clearInterval(timer);
      loop.disable();
    },
  };
}
