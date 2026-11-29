// The engine's enums as named OpenAPI components (ADR-0040 §1.6): defined once here, reused by every route schema that
// shows them (the Job type list, the Job resource and its filters).
import { z } from "zod";
import {
  COST_STATUSES,
  JOB_EXECUTIONS,
  JOB_KINDS,
  JOB_STATES,
  JOB_VISIBILITIES,
  REF_KINDS,
  STEP_STATES,
} from "./enums.ts";

export const JobStateSchema = z.enum(JOB_STATES).meta({ id: "JobState" });
export const StepStateSchema = z.enum(STEP_STATES).meta({ id: "StepState" });
export const JobKindSchema = z.enum(JOB_KINDS).meta({ id: "JobKind" });
export const JobVisibilitySchema = z.enum(JOB_VISIBILITIES).meta({ id: "JobVisibility" });
export const JobExecutionSchema = z.enum(JOB_EXECUTIONS).meta({ id: "JobExecution" });
export const RefKindSchema = z.enum(REF_KINDS).meta({ id: "RefKind" });
export const CostStatusSchema = z.enum(COST_STATUSES).meta({ id: "CostStatus" });
