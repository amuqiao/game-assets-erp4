// Wake-ups for waiting orchestrations (ADR-0015 §2): the state-change trigger notifies with the Job id in the
// transaction that changes it; one LISTEN connection per process fans the ids out to watchers. Correctness only reads
// the database, a notification only shortens the wait: after a reconnect every watcher re-checks.
import type { Logger } from "@erp4/platform";
import pg from "pg";
import { JOB_CHANGED_CHANNEL } from "./ddl.ts";

/** A waiter's view: a generation that grows whenever a watched Job (or the connection) changed. */
export interface JobWatch {
  generation(): number;
  /** Resolves once the generation is past `seen`, after `recheckMs`, or when `signal` aborts (then it rejects). */
  changed(seen: number, recheckMs: number, signal: AbortSignal): Promise<void>;
  dispose(): void;
}

interface Watcher {
  readonly ids: ReadonlySet<string>;
  generation: number;
  wake: (() => void) | undefined;
}

export interface JobSignals {
  watch(ids: readonly string[]): JobWatch;
  close(): Promise<void>;
}

const RECONNECT_MS = 1_000;

/** Opens the LISTEN connection; resolves once the subscription is in place (no silent fallback to polling only). */
export async function startJobSignals(options: {
  readonly databaseUrl: string;
  readonly logger: Logger;
}): Promise<JobSignals> {
  const watchers = new Set<Watcher>();
  let stopped = false;
  let client: pg.Client | undefined;

  const bump = (watcher: Watcher) => {
    watcher.generation += 1;
    watcher.wake?.();
  };

  const connect = async (): Promise<void> => {
    const next = new pg.Client({ connectionString: options.databaseUrl });
    next.on("notification", (message) => {
      if (message.channel !== JOB_CHANGED_CHANNEL || message.payload === undefined) return;
      for (const watcher of watchers) if (watcher.ids.has(message.payload)) bump(watcher);
    });
    next.on("error", (error) => {
      options.logger.warn({ event: "jobs.signals_lost", err: error }, "job signal connection lost");
      reconnect(next);
    });
    next.on("end", () => reconnect(next));
    try {
      await next.connect();
      await next.query(`LISTEN ${JOB_CHANGED_CHANNEL}`);
    } catch (error) {
      // Not the current client, so its `end` does not reconnect; the original error is the one reported.
      await next
        .end()
        .catch((endError: unknown) =>
          options.logger.warn(
            { event: "jobs.signals_close_failed", err: endError },
            "closing a failed connection failed",
          ),
        );
      throw error;
    }
    client = next;
  };

  const reconnect = (broken: pg.Client) => {
    if (stopped || client !== broken) return;
    client = undefined;
    // The connection is already broken; ending it only releases the socket, its own error is not news.
    broken.end().catch(() => undefined);
    const retry = () => {
      if (stopped) return;
      connect()
        .then(() => {
          // Notifications sent while disconnected are lost: everyone re-checks.
          for (const watcher of watchers) bump(watcher);
        })
        .catch((error: unknown) => {
          options.logger.warn({ event: "jobs.signals_reconnect_failed", err: error }, "job signal reconnect failed");
          setTimeout(retry, RECONNECT_MS).unref();
        });
    };
    setTimeout(retry, RECONNECT_MS).unref();
  };

  await connect();

  return {
    watch(ids) {
      if (stopped) throw new Error("Job signals are closed");
      const watcher: Watcher = { ids: new Set(ids), generation: 0, wake: undefined };
      watchers.add(watcher);
      return {
        generation: () => watcher.generation,
        changed: (seen, recheckMs, signal) =>
          new Promise<void>((resolve, reject) => {
            if (signal.aborted) {
              reject(signal.reason);
              return;
            }
            if (watcher.generation !== seen) {
              resolve();
              return;
            }
            const done = () => {
              clearTimeout(timer);
              signal.removeEventListener("abort", onAbort);
              watcher.wake = undefined;
            };
            const onAbort = () => {
              done();
              reject(signal.reason);
            };
            const timer = setTimeout(() => {
              done();
              resolve();
            }, recheckMs);
            timer.unref();
            signal.addEventListener("abort", onAbort, { once: true });
            watcher.wake = () => {
              done();
              resolve();
            };
          }),
        dispose: () => {
          watcher.wake = undefined;
          watchers.delete(watcher);
        },
      };
    },
    async close() {
      stopped = true;
      for (const watcher of watchers) watcher.wake = undefined;
      watchers.clear();
      const current = client;
      client = undefined;
      await current?.end();
    },
  };
}
