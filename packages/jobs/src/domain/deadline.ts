// Engine-made timeouts (ADR-0015 §6): an attempt's deadline counts from when it starts running, not from admission, so
// queueing does not eat into its own `timeout_ms`; `cap` (the parent's deadline, absolute) bounds it. No DBOS timeouts.

/**
 * `min(cap, startedAt + timeout_ms)`; the cap alone for a type without a timeout, null without either. Decided once,
 * at the attempt's first start.
 */
export function deadlineOf(startedAt: Date, timeoutMs: number | undefined, cap: Date | null): Date | null {
  const own = timeoutMs === undefined ? null : new Date(startedAt.getTime() + timeoutMs);
  if (own === null) return cap;
  if (cap === null) return own;
  return own.getTime() <= cap.getTime() ? own : cap;
}
