// Consecutive failures (ADR-0017 §2 「结算与连续失败」, R2): over the rings that count — created at or after
// `counted_from`, not manual, settled (or refused at admission, which has no Job) — newest due time first, count
// FAILED and REJECTED until the first success; CANCELED is skipped (neither counted nor clearing the count).

/** A ring as the count reads it. */
export interface CountedRing {
  readonly outcome: string;
  /** The settled Job's terminal state; null for a ring without a Job (REJECTED). */
  readonly job_state: string | null;
}

/** `rings` newest due time first, already limited to the rings that count. */
export function consecutiveFailures(rings: readonly CountedRing[]): number {
  let failures = 0;
  for (const ring of rings) {
    if (ring.outcome === "REJECTED") {
      failures += 1;
      continue;
    }
    if (ring.job_state === "SUCCEEDED") break;
    if (ring.job_state === "FAILED") failures += 1;
    // CANCELED: skipped.
  }
  return failures;
}
