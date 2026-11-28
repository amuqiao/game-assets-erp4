// Cost rules (ADR-0019 §5): money is recorded on attempts; an attempt's summary is its own spending plus the summaries
// of the child attempts it opened (`parent_attempt`); a Job's cost is the sum of its attempts' summaries; totals only
// ever take roots. Free means no cost at all (null), not zero.
import type { Cost, Micros } from "../contract/define.ts";

export function addMicros(a: Micros, b: Micros): Micros {
  const sum: Record<string, number> = { ...a };
  for (const [currency, amount] of Object.entries(b)) sum[currency] = (sum[currency] ?? 0) + amount;
  return sum;
}

/** The sum of costs; PENDING wins (a total containing an unknown spending is to be checked). */
export function sumCosts(costs: readonly (Cost | null)[]): Cost | null {
  let total: Cost | null = null;
  for (const cost of costs) {
    if (cost === null) continue;
    total =
      total === null
        ? { status: cost.status, micros: { ...cost.micros } }
        : {
            status: total.status === "PENDING" || cost.status === "PENDING" ? "PENDING" : "CONFIRMED",
            micros: addMicros(total.micros, cost.micros),
          };
  }
  return total;
}

/** One attempt as cost summing sees it. */
export interface CostAttempt {
  readonly job_id: string;
  readonly attempt: number;
  readonly parent_job_id: string | null;
  readonly parent_attempt: number | null;
  readonly cost: Cost | null;
}

/** Each attempt's summary in a tree (own + child attempts it opened, recursively), keyed `<job_id>#<attempt>`. */
export function attemptSummaries(attempts: readonly CostAttempt[]): Map<string, Cost | null> {
  const key = (jobId: string, attempt: number) => `${jobId}#${attempt}`;
  const children = new Map<string, CostAttempt[]>();
  for (const a of attempts) {
    if (a.parent_job_id === null || a.parent_attempt === null) continue;
    const parent = key(a.parent_job_id, a.parent_attempt);
    children.set(parent, [...(children.get(parent) ?? []), a]);
  }
  const summaries = new Map<string, Cost | null>();
  const summary = (a: CostAttempt): Cost | null => {
    const k = key(a.job_id, a.attempt);
    const known = summaries.get(k);
    if (known !== undefined || summaries.has(k)) return known ?? null;
    const total = sumCosts([a.cost, ...(children.get(k) ?? []).map(summary)]);
    summaries.set(k, total);
    return total;
  };
  for (const a of attempts) summary(a);
  return summaries;
}

/** A Job's cost: the sum of its attempts' summaries. */
export function jobCost(jobId: string, attempts: readonly CostAttempt[]): Cost | null {
  const summaries = attemptSummaries(attempts);
  return sumCosts(
    attempts.filter((a) => a.job_id === jobId).map((a) => summaries.get(`${a.job_id}#${a.attempt}`) ?? null),
  );
}
