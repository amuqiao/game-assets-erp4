// The buy-once ledger's decision at step 1 (ADR-0042 §7, ADR-0019 §3): given the locked call row (or none yet), whether
// this worker process has the call in its in-flight table and which attempt runs, what the execution does next. "In
// flight" is about the sending process, never the attempt's state: the in-flight table is only trusted for rows this
// process (its boot id) sent. Pure: the caller does the I/O the verdict names.

export const CALL_STATES = ["OPENED", "SENDING", "RECEIVED", "RECORDED", "REJECTED", "UNKNOWN"] as const;
export type CallState = (typeof CALL_STATES)[number];

/** The ledger columns the decision reads. */
export interface CallFacts {
  readonly state: CallState;
  readonly sender_boot_id: string | null;
  readonly sha256: string | null;
  /** Null once a response came without an audio part (nothing to take over). */
  readonly audio_key: string | null;
}

export interface Here {
  /** This worker process's boot id. */
  readonly bootId: string;
  readonly attempt: number;
  /** The attempt that owns this call's entry in this process's in-flight table, or null when it has none. */
  readonly inFlightAttempt: number | null;
}

export type Verdict =
  /** No send happened or the provider refused (no money): check the breaker, then send. */
  | { readonly kind: "SEND" }
  /** This process is sending for this same attempt: wait for that send and use its outcome. */
  | { readonly kind: "AWAIT" }
  /** This process is sending for another attempt: retryable AUDIO_IN_FLIGHT. */
  | { readonly kind: "IN_FLIGHT" }
  /** A sender that is gone received and hashed the audio: take it over if its objects are complete, else AUDIO_LOST. */
  | { readonly kind: "ADOPT" }
  /** A sender that is gone received a response without audio: AUDIO_NO_OUTPUT (its cost is recorded). */
  | { readonly kind: "NO_OUTPUT" }
  /** A sender that is gone never recorded a receipt: mark UNKNOWN in this transaction, then COST_UNKNOWN. */
  | { readonly kind: "MARK_UNKNOWN" }
  /** The audio was received (RECEIVED, RECORDED): deliver it from the ledger, nothing sent or charged. */
  | { readonly kind: "DELIVER" }
  /** Spending is unknown already (final): COST_UNKNOWN, nothing written. */
  | { readonly kind: "COST_UNKNOWN" };

export function decide(call: CallFacts | null, here: Here): Verdict {
  if (call === null) return { kind: "SEND" };
  switch (call.state) {
    case "OPENED":
    case "REJECTED":
      return { kind: "SEND" };
    case "RECEIVED":
    case "RECORDED":
      return { kind: "DELIVER" };
    case "UNKNOWN":
      return { kind: "COST_UNKNOWN" };
    case "SENDING": {
      const ours = call.sender_boot_id === here.bootId && here.inFlightAttempt !== null;
      if (ours) return here.inFlightAttempt === here.attempt ? { kind: "AWAIT" } : { kind: "IN_FLIGHT" };
      if (call.sha256 === null) return { kind: "MARK_UNKNOWN" };
      return call.audio_key === null ? { kind: "NO_OUTPUT" } : { kind: "ADOPT" };
    }
  }
}

/** The breaker's view of a sibling call under the same root (ADR-0019 §4). */
export interface SiblingFacts {
  readonly state: CallState;
  readonly sender_boot_id: string | null;
  readonly sha256: string | null;
}

/**
 * Whether a sibling halts purchases under its root: its spending is unknown, or it is being sent by a process that is
 * not this one and has not recorded a receipt. In-flight siblings of this process and hashed rows (AUDIO_LOST
 * included: their cost is confirmed) do not count. The store's SQL is the same predicate.
 */
export function halts(sibling: SiblingFacts, bootId: string): boolean {
  if (sibling.state === "UNKNOWN") return true;
  return sibling.state === "SENDING" && sibling.sha256 === null && sibling.sender_boot_id !== bootId;
}
