// Engine enums (ADR-0040 §1.6). Each is a const tuple plus its union type, so zod enums and OpenAPI come from one list.

/** A Job's and an attempt's state (ADR-0014 §5); the last three are terminal. */
export const JOB_STATES = ["QUEUED", "RUNNING", "SUCCEEDED", "FAILED", "CANCELED"] as const;
export type JobState = (typeof JOB_STATES)[number];

export const TERMINAL_STATES = ["SUCCEEDED", "FAILED", "CANCELED"] as const satisfies readonly JobState[];
export type TerminalState = (typeof TERMINAL_STATES)[number];

export function isTerminal(state: JobState): state is TerminalState {
  return (TERMINAL_STATES as readonly JobState[]).includes(state);
}

/** A step of an attempt as the attempt timeline shows it (ADR-0040 §2.2 J11). */
export const STEP_STATES = ["RUNNING", "SUCCEEDED", "FAILED", "CANCELED"] as const;
export type StepState = (typeof STEP_STATES)[number];

/** A human grouping of Job types (ADR-0014 §2). */
export const JOB_KINDS = ["PRODUCTION", "BATCH", "COMPOSITE", "OBJECT_ACTION", "PLAIN"] as const;
export type JobKind = (typeof JOB_KINDS)[number];

export const JOB_VISIBILITIES = ["PUBLIC", "INTERNAL"] as const;
export type JobVisibility = (typeof JOB_VISIBILITIES)[number];

export const JOB_EXECUTIONS = ["LEAF", "ORCHESTRATED"] as const;
export type JobExecution = (typeof JOB_EXECUTIONS)[number];

/** Kinds of neutral references in `job_inputs` (the `x-ref` kinds, ADR-0012 §2). */
export const REF_KINDS = ["ITEM", "GRADE", "IMAGE_EVIDENCE", "AUDIO_EVIDENCE"] as const;
export type RefKind = (typeof REF_KINDS)[number];

export const COST_STATUSES = ["CONFIRMED", "PENDING"] as const;
export type CostStatus = (typeof COST_STATUSES)[number];
