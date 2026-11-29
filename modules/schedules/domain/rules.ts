// What may be done to a schedule and why not (ADR-0040 §2.6 `actions`, ADR-0010): one function per operation, shared
// by the `actions` of the views and by the use cases that refuse the operation. System schedules are read-only (pause,
// resume and trigger only); DONE / EXPIRED schedules are only deleted.
import type { ScheduleOrigin, ScheduleState } from "../contract/schemas.ts";

export interface ScheduleFacts {
  readonly origin: ScheduleOrigin;
  readonly state: ScheduleState;
  /** Why the stored Job definition no longer holds, or null. */
  readonly definitionProblem: string | null;
}

/** A refusal: a registered code, and a specific reason when the code's title is not enough. */
export interface Refusal {
  readonly code: string;
  readonly reason?: string;
}

const refuse = (code: string, reason?: string): Refusal => (reason === undefined ? { code } : { code, reason });

const finished = (state: ScheduleState) => state === "DONE" || state === "EXPIRED";

export function editRefusal(schedule: ScheduleFacts): Refusal | null {
  if (schedule.origin === "SYSTEM") return refuse("SCHEDULE_SYSTEM_READONLY");
  if (finished(schedule.state)) return refuse("SCHEDULE_FINISHED");
  return null;
}

export function deleteRefusal(schedule: ScheduleFacts): Refusal | null {
  return schedule.origin === "SYSTEM" ? refuse("SCHEDULE_SYSTEM_READONLY") : null;
}

export function pauseRefusal(schedule: ScheduleFacts): Refusal | null {
  if (finished(schedule.state)) return refuse("SCHEDULE_FINISHED");
  if (schedule.state === "PAUSED") return refuse("SCHEDULE_ALREADY_PAUSED");
  return null;
}

/** Resuming needs a paused schedule whose definition still holds (it would pause again at its next ring). */
export function resumeRefusal(schedule: ScheduleFacts): Refusal | null {
  if (finished(schedule.state)) return refuse("SCHEDULE_FINISHED");
  if (schedule.state !== "PAUSED") return refuse("SCHEDULE_NOT_PAUSED");
  if (schedule.definitionProblem !== null) return refuse("SCHEDULE_DEFINITION_INVALID", schedule.definitionProblem);
  return null;
}

/** «立即执行»: allowed while paused (R3); refused once finished or when the definition no longer holds. */
export function triggerRefusal(schedule: ScheduleFacts): Refusal | null {
  if (finished(schedule.state)) return refuse("SCHEDULE_FINISHED");
  if (schedule.definitionProblem !== null) return refuse("SCHEDULE_DEFINITION_INVALID", schedule.definitionProblem);
  return null;
}
