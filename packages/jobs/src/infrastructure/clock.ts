// The engine's clock (ADR-0015 §9): `now` and the timers that fire at an instant of that clock (the deadline signals of
// attempts and of waits for children). Production uses the system clock; a test clock moves time forward at once and
// fires the timers that fall due, so deadline tests do not depend on real milliseconds.

export interface ClockTimer {
  cancel(): void;
}

export interface EngineClock {
  now(): Date;
  /** Calls `fire` once, when the clock reaches `atMs` (epoch milliseconds); one already due fires at once. */
  timer(atMs: number, fire: () => void): ClockTimer;
}

/** setTimeout's largest delay (a longer one fires at once with a warning); longer waits are armed in turns. */
const MAX_DELAY_MS = 2 ** 31 - 1;

/**
 * A timer over `now`, armed on real time (it keeps the process from exiting for nothing: unref'd): it re-checks the
 * clock whenever the real timer fires, so a timer set a long way ahead or woken a hair early still fires only once
 * `now() >= atMs`. `poke` re-checks at once (a test clock calls it after moving forward).
 */
export function createClockTimer(
  now: () => number,
  atMs: number,
  fire: () => void,
): ClockTimer & { poke(): void; readonly done: boolean } {
  let timeout: NodeJS.Timeout | undefined;
  let done = false;
  const check = () => {
    if (done) return;
    clearTimeout(timeout);
    const remaining = atMs - now();
    if (remaining <= 0) {
      done = true;
      fire();
      return;
    }
    timeout = setTimeout(check, Math.min(remaining, MAX_DELAY_MS));
    timeout.unref();
  };
  check();
  return {
    cancel() {
      done = true;
      clearTimeout(timeout);
    },
    poke: check,
    get done() {
      return done;
    },
  };
}

export const systemClock: EngineClock = {
  now: () => new Date(),
  timer: (atMs, fire) => createClockTimer(Date.now, atMs, fire),
};
