// The worker process's in-flight sends (ADR-0042 §7, ADR-0019 §3): a random `boot_id` per process and a table of sends keyed by
// `(job_id, seq)`, registered once step 1 committed and removed when the send's pipeline (steps 2–5) settles. Stopping
// first refuses new sends (AUDIO_SEND_DEFERRED), then waits until the table is empty, at most the provider timeout.
import { randomUUID } from "node:crypto";

export interface InFlightSend {
  readonly attempt: number;
  /** The send's pipeline: resolves with its outcome (or rejects with its failure). */
  readonly done: Promise<unknown>;
}

export interface AudioSends {
  /** This process's boot id (`audio.calls.sender_boot_id`). */
  readonly bootId: string;
  /** True once stopping began: step 1 refuses to send. */
  readonly stopping: boolean;
  get(jobId: string, seq: number): InFlightSend | undefined;
  /** Registers a send; it leaves the table when `done` settles. */
  track(jobId: string, seq: number, attempt: number, done: Promise<unknown>): void;
  /** Refuses new sends, then waits for the in-flight ones (at most `timeoutMs`); true when the table emptied. */
  stop(timeoutMs: number): Promise<boolean>;
  /** The keys in flight (`<job_id>:<seq>`), for logs and tests. */
  keys(): string[];
}

export interface AudioSendsOptions {
  readonly bootId?: string;
  /** Waits `ms` (stop's upper bound); tests resolve it at once instead of waiting for real time. */
  readonly delay?: (ms: number) => Promise<void>;
}

const keyOf = (jobId: string, seq: number) => `${jobId}:${seq}`;

function realDelay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms).unref());
}

export function createAudioSends(options: AudioSendsOptions = {}): AudioSends {
  const table = new Map<string, InFlightSend>();
  const delay = options.delay ?? realDelay;
  let stopping = false;
  return {
    bootId: options.bootId ?? randomUUID(),
    get stopping() {
      return stopping;
    },
    get: (jobId, seq) => table.get(keyOf(jobId, seq)),
    track(jobId, seq, attempt, done) {
      const key = keyOf(jobId, seq);
      if (table.has(key)) throw new Error(`Audio send ${key} is in flight already`);
      const entry: InFlightSend = { attempt, done };
      table.set(key, entry);
      const remove = () => {
        if (table.get(key) === entry) table.delete(key);
      };
      done.then(remove, remove);
    },
    async stop(timeoutMs) {
      stopping = true;
      const pending = [...table.values()].map((send) => send.done.then(noop, noop));
      if (pending.length === 0) return true;
      const drained = Promise.all(pending).then(() => true);
      return Promise.race([drained, delay(timeoutMs).then(() => table.size === 0)]);
    },
    keys: () => [...table.keys()],
  };
}

function noop(): void {}
