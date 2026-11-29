// A test clock for the engine's `now`: real time plus an offset that tests move forward. Time keeps flowing for
// everything that waits on real time (DBOS queues, LISTEN/NOTIFY), while a fixture can jump past a deadline at once
// instead of sleeping until it passes.

export interface TestClock {
  readonly now: () => Date;
  /** Moves the clock forward by `ms`; never backwards. */
  advance(ms: number): void;
}

export function createTestClock(): TestClock {
  let offset = 0;
  return {
    now: () => new Date(Date.now() + offset),
    advance(ms) {
      if (!(ms > 0)) throw new Error(`a test clock only moves forward (got ${ms} ms)`);
      offset += ms;
    },
  };
}
