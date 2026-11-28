// How modules get Job submission (ADR-0013 §2): the `jobs` module's service, which modules reach with
// `ctx.use("jobs")` (they list `jobs` in `depends`). The service object exists before phase 2 builds; the engine behind
// it is created only after every module was built, from all module and game Job types, and is frozen from then on.
// Any call before that throws: building must not submit or read Jobs, it only keeps the capability.
import type { AnyJobType, JobEngine } from "@erp4/jobs";

export type JobsService = Pick<
  JobEngine,
  "validate" | "admit" | "cancel" | "retry" | "setHandled" | "readJob" | "readAttempts"
> & {
  /** The Job types the engine runs (platform and game), in registration order. */
  types(): readonly AnyJobType[];
};

export interface JobsServiceHandle {
  readonly service: JobsService;
  /** Hands the frozen engine and its types to the service; once only. */
  bind(engine: JobEngine, types: readonly AnyJobType[]): void;
}

export function createJobsService(): JobsServiceHandle {
  let bound: { engine: JobEngine; types: readonly AnyJobType[] } | undefined;
  const ready = () => {
    if (bound === undefined)
      throw new Error("The Job engine is not assembled yet: Job calls are not allowed during build");
    return bound;
  };
  const service: JobsService = Object.freeze({
    validate: (request) => ready().engine.validate(request),
    admit: (tx, request) => ready().engine.admit(tx, request),
    cancel: (jobId) => ready().engine.cancel(jobId),
    retry: (jobId, nodeJobId) => ready().engine.retry(jobId, nodeJobId),
    setHandled: (jobId, handled) => ready().engine.setHandled(jobId, handled),
    readJob: (tx, jobId) => ready().engine.readJob(tx, jobId),
    readAttempts: (tx, jobId) => ready().engine.readAttempts(tx, jobId),
    types: () => ready().types,
  } satisfies JobsService);
  return {
    service,
    bind(engine, types) {
      if (bound !== undefined) throw new Error("The Job engine is already bound");
      bound = { engine, types: Object.freeze([...types]) };
    },
  };
}
