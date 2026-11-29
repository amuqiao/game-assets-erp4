// Request schemas of the schedules routes (ADR-0040 §2.6) that no other module reuses.
import {
  arrayParam,
  clientHeaders,
  idempotencyKeyHeader,
  pageParams,
  ScopeSchema,
  sortParam,
  validateOnlyParam,
} from "@erp4/platform";
import { z } from "zod";
import { ScheduleOriginSchema, ScheduleRunOutcomeSchema, ScheduleStateSchema } from "../contract/schemas.ts";

const dateTime = z.iso.datetime();

/** S1: `state` leaves out DONE unless asked for. */
export const ScheduleListQuery = z.strictObject({
  scope: ScopeSchema.default("GAME"),
  origin: arrayParam(ScheduleOriginSchema).optional(),
  state: arrayParam(ScheduleStateSchema).optional(),
  job_type: arrayParam(z.string()).optional(),
  q: z.string().optional(),
  sort: sortParam(["next_run_at", "created_at", "name"]).optional(),
  ...pageParams,
});

/** S11. */
export const ScheduleRunListQuery = z.strictObject({
  outcome: arrayParam(ScheduleRunOutcomeSchema).optional(),
  due_at_from: dateTime.optional(),
  due_at_to: dateTime.optional(),
  sort: sortParam(["due_at"]).optional(),
  ...pageParams,
});

export const ValidateOnlyQuery = z.strictObject({ validate_only: validateOnlyParam });

/** S10: an optional idempotency key (the `schedule:` prefix is the scan's). */
export const triggerHeaders = clientHeaders.extend({ "idempotency-key": idempotencyKeyHeader });
