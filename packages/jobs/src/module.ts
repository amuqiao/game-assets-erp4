// The platform module `jobs` (ADR-0012 §1, ADR-0013 §2): registers the engine's error codes, its settings and the two
// default queues through the same assembly as business modules. The engine itself is created by the host before
// assembly (`createJobEngine`, the `jobs` service modules receive) and frozen with the assembled Job types and queues,
// because module Job types only exist after phase 2.
import { defineModule, integerFromText, type ObjectKind, type ReferenceChecker } from "@erp4/platform";
import { z } from "zod";
import { defineQueue } from "./contract/define.ts";
import type { RefKind } from "./contract/enums.ts";
import { JOBS_ERRORS } from "./contract/errors.ts";
import type { JobEngine } from "./engine.ts";

/** Orchestration waits hold their slot, so this queue has no global or partition limit (ADR-0015 §3). */
export const ORCHESTRATION_QUEUE = defineQueue({ name: "jobs.orchestration", workerConcurrency: 64 });
/** Leaf work without its own resource limits. */
export const DEFAULT_QUEUE = defineQueue({ name: "jobs.default", workerConcurrency: 8 });

export const JobsSettings = z.strictObject({
  /** Threads of the `ctx.compute` pool (`ERP4_JOBS_COMPUTE_THREADS`); CPU queues keep workerConcurrency ≤ this. */
  compute_threads: z.preprocess(integerFromText, z.int().min(1).max(64)).default(2),
});

export const jobsModule = defineModule({
  name: "jobs",
  depends: [],
  settings: JobsSettings,
  errors: JOBS_ERRORS,
  build: () => ({ queues: [ORCHESTRATION_QUEUE, DEFAULT_QUEUE] }),
});

/**
 * The reference checker of objects unfinished Jobs consume (ADR-0014 §3, ADR-0025 §1): a referenced object bound as an
 * input of a queued or running Job (a batch root binds every planned input) is held by that Job and cannot be deleted.
 * `kind` is both the reference kind in `job_inputs` and the object kind deletions check.
 */
export function jobInputHolders(engine: Pick<JobEngine, "inputHolders">, kind: RefKind & ObjectKind): ReferenceChecker {
  return {
    kind,
    async check(tx, ids) {
      const holders = await engine.inputHolders(tx, kind, ids);
      return holders.map((h) => ({ id: h.ref_id, holder: { kind: "JOB", id: h.job_id, name: h.title } }));
    },
  };
}
