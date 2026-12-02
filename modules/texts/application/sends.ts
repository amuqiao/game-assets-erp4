// The worker process's in-flight text requests (ADR-0015 §8, M7): a text request is paid per call, so a stopping worker
// refuses new ones and waits for those in flight, at most the bound it is given (the same single budget as the image
// sends and the PM2 kill timeout). No ledger: a request lost to a crash is simply asked again (ADR-0019 §3).

export interface TextSends {
  /** True once stopping began: a new request is refused. */
  readonly stopping: boolean;
  /** Runs one request as an in-flight send; it counts until it settles, whether it succeeds or fails. */
  run<T>(request: () => Promise<T>): Promise<T>;
  /** Number of requests in flight. */
  readonly inFlight: number;
  /** Refuses new requests, then waits for the in-flight ones (at most `timeoutMs`); true when none are left. */
  stop(timeoutMs: number): Promise<boolean>;
}

export interface TextSendsOptions {
  /** Waits `ms` (stop's upper bound); tests resolve it at once instead of waiting for real time. */
  readonly delay?: (ms: number) => Promise<void>;
}

function realDelay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms).unref());
}

export function createTextSends(options: TextSendsOptions = {}): TextSends {
  const pending = new Set<Promise<unknown>>();
  const delay = options.delay ?? realDelay;
  let stopping = false;
  return {
    get stopping() {
      return stopping;
    },
    get inFlight() {
      return pending.size;
    },
    run(request) {
      // Counted before the request starts, so the request itself already sees itself in flight.
      let release!: () => void;
      const slot = new Promise<void>((resolve) => {
        release = resolve;
      });
      pending.add(slot);
      const free = () => {
        pending.delete(slot);
        release();
      };
      try {
        const done = request();
        done.then(free, free);
        return done;
      } catch (error) {
        free();
        throw error;
      }
    },
    async stop(timeoutMs) {
      stopping = true;
      if (pending.size === 0) return true;
      const settled = Promise.allSettled([...pending]).then(() => true);
      return Promise.race([settled, delay(timeoutMs).then(() => pending.size === 0)]);
    },
  };
}
