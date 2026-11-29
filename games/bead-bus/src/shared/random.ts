// A small seeded generator (ADR-0028 §2): the same seed always yields the same sequence, on every engine.

/** Seeds are unsigned 32-bit integers. */
export const SEED_LIMIT = 2 ** 32;

/** The seed of the `index`-th entry of a series that starts at `seed` (wraps inside the seed range). */
export function seedAt(seed: number, index: number): number {
  return (seed + index) % SEED_LIMIT;
}

/** mulberry32: returns a function giving floats in [0, 1). Integer arithmetic only, so results are portable. */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / SEED_LIMIT;
  };
}

/** An integer in [0, bound) from a generator made by `mulberry32`; `bound` must be a positive integer. */
export function nextInt(random: () => number, bound: number): number {
  return Math.floor(random() * bound);
}
