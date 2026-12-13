// How modules get Job submission (ADR-0013 §2): the `jobs` module's service, which modules reach with
// `ctx.use("jobs")` (they list `jobs` in `depends`). It is a view of the engine, which the host creates before phase 2
// and freezes with every module and game Job type after it; any call before the freeze throws (the engine refuses),
// so building cannot submit or read Jobs, it only keeps the capability.
import type { JobEngine } from "@erp4/jobs";

export type JobsService = Pick<
  JobEngine,
  | "validate"
  | "admit"
  | "checkDefinition"
  | "cancel"
  | "cancelIn"
  | "cancelWorkflows"
  | "retry"
  | "retryIn"
  | "setHandled"
  | "readJob"
  | "jobSummaries"
  | "readAttempts"
  | "inputHolders"
  | "listJobs"
  | "types"
>;

/** The part of the engine modules may use (not register, freeze, connect or launch it). */
export function jobsServiceOf(engine: JobEngine): JobsService {
  return Object.freeze({
    validate: engine.validate,
    admit: engine.admit,
    checkDefinition: engine.checkDefinition,
    cancel: engine.cancel,
    cancelIn: engine.cancelIn,
    cancelWorkflows: engine.cancelWorkflows,
    retry: engine.retry,
    retryIn: engine.retryIn,
    setHandled: engine.setHandled,
    readJob: engine.readJob,
    jobSummaries: engine.jobSummaries,
    readAttempts: engine.readAttempts,
    inputHolders: engine.inputHolders,
    listJobs: engine.listJobs,
    types: engine.types,
  } satisfies JobsService);
}
