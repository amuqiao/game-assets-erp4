// The page's clock: real elapsed time becomes whole ticks of the rules. Frame lengths never reach the rules: the same
// elapsed time gives the same tick count however it is cut into frames, so an outcome does not depend on the frame
// rate (inputs are recorded by tick, and `simulate` replays them). Whole milliseconds times ticks per second keeps the
// accumulator an exact integer. A frame longer than MAX_FRAME_MS (a tab coming back) counts as MAX_FRAME_MS.

export const TICKS_PER_SECOND = 6;
export const MAX_FRAME_MS = 250;

export interface Clock {
  /** Milliseconds times ticks per second not yet turned into ticks. */
  acc: number;
}

export const newClock = (): Clock => ({ acc: 0 });

/** Advances the clock by one frame and returns how many ticks to run now. */
export function advance(clock: Clock, frameMs: number, ticksPerSecond: number = TICKS_PER_SECOND): number {
  if (!Number.isFinite(frameMs) || frameMs < 0) throw new Error(`clock: bad frame length ${frameMs}`);
  clock.acc += Math.min(MAX_FRAME_MS, Math.round(frameMs)) * ticksPerSecond;
  const ticks = Math.floor(clock.acc / 1000);
  clock.acc -= ticks * 1000;
  return ticks;
}
