// A child's end as its parent's wait hands it to the orchestration code (ADR-0015 §2): the SDK's `ChildOutcome`.
import type { ChildOutcome } from "../contract/define.ts";
import type { TerminalState } from "../contract/enums.ts";

/** The code a canceled child carries (registered by the engine, never an attempt's failure). */
export const CHILD_CANCELED = "JOB_CANCELED";

export interface EndedChild {
  readonly id: string;
  readonly state: TerminalState;
  readonly result: unknown;
  readonly failure: { readonly code: string; readonly retryable: boolean } | null;
}

export function childOutcome(child: EndedChild): ChildOutcome {
  switch (child.state) {
    case "SUCCEEDED":
      return { state: "SUCCEEDED", job_id: child.id, result: child.result };
    case "FAILED":
      if (child.failure === null) throw new Error(`Failed child ${child.id} has no failure record`);
      return { state: "FAILED", job_id: child.id, code: child.failure.code, retryable: child.failure.retryable };
    case "CANCELED":
      return { state: "CANCELED", job_id: child.id, code: CHILD_CANCELED, retryable: true };
  }
}
