// Engine-made timeouts (ADR-0015 §6): each attempt gets `min(opened + timeout, parent's deadline)`; no DBOS timeouts.

export function deadlineOf(openedAt: Date, timeoutMs: number | undefined, parentDeadline: Date | null): Date | null {
  const own = timeoutMs === undefined ? null : new Date(openedAt.getTime() + timeoutMs);
  if (own === null) return parentDeadline;
  if (parentDeadline === null) return own;
  return own.getTime() <= parentDeadline.getTime() ? own : parentDeadline;
}
