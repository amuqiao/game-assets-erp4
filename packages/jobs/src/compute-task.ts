// @erp4/jobs/compute-task: what a thread-pool task file (`ctx.compute`, ADR-0014 §4, ADR-0026 §5) imports from the
// engine. A task file runs in a piscina thread with Node's own type stripping, so this entry stays tiny and erasable:
// piscina's `move`, re-exported so task files need not depend on piscina themselves. It must be the same piscina the
// pool runs (its movable marker is a module-local symbol), which this package's dependency guarantees.
import { move as piscinaMove, transferableSymbol, valueSymbol } from "piscina";

/**
 * Marks a buffer (or a view on one) to be moved back to the calling thread instead of copied; return what this
 * returns. The whole underlying `ArrayBuffer` is transferred and detached here, so pass an exact-length buffer nothing
 * else in the thread reads afterwards. Typed as the value the caller receives: piscina unwraps the marker on the way.
 */
export const move = piscinaMove as <T extends ArrayBuffer | ArrayBufferView>(value: T) => T;

/** Whether `value` came from `move` (piscina's own marker: a value and a transferable under its two symbols). */
export function isMovable(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const marked = value as Record<symbol, unknown>;
  return marked[transferableSymbol] !== undefined && marked[valueSymbol] !== undefined;
}
