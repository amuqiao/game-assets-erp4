// A test clock for the engine (`EngineClock`, ADR-0015 §9): real time plus an offset that tests move forward. Time keeps
// flowing for everything that waits on real time (DBOS queues, LISTEN/NOTIFY), while a test can jump past a deadline at
// once: `advance` moves the offset and fires, at that moment, every timer the new time made due (the attempts' and
// waits' deadline signals), so deadline tests never wait for real milliseconds.
import { type ClockTimer, createClockTimer, type EngineClock } from "@erp4/jobs";

export interface TestClock extends EngineClock {
  /** Moves the clock forward by `ms`, firing the timers that fall due; never backwards. */
  advance(ms: number): void;
}

export function createTestClock(): TestClock {
  let offset = 0;
  const now = () => Date.now() + offset;
  const timers = new Set<ReturnType<typeof createClockTimer>>();
  return {
    now: () => new Date(now()),
    timer(atMs, fire): ClockTimer {
      const timer = createClockTimer(now, atMs, fire);
      if (!timer.done) timers.add(timer);
      return {
        cancel() {
          timers.delete(timer);
          timer.cancel();
        },
      };
    },
    advance(ms) {
      if (!(ms > 0)) throw new Error(`a test clock only moves forward (got ${ms} ms)`);
      offset += ms;
      for (const timer of [...timers]) {
        timer.poke();
        if (timer.done) timers.delete(timer);
      }
    },
  };
}
