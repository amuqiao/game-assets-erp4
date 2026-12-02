// The engine's minute task (ADR-0014 §7): reconciliation, the worker heartbeat, then the scanners the host injects
// (`schedules.scan` from M5). Reconciliation is one-way (ADR-0014 §5) plus the single reverse action of ADR-0015 §6.
import type { MaintenanceScanner } from "../contract/define.ts";
import { isTerminal } from "../contract/enums.ts";
import { failureOf } from "../domain/failure.ts";
import { ACTIVE_WORKFLOW_STATUSES, ATTEMPT_WORKFLOW } from "../infrastructure/dbos.ts";
import type { HealthSampler } from "../infrastructure/health.ts";
import * as store from "../infrastructure/store.ts";
import { cancelWorkflows, type EngineCore } from "./core.ts";
import { closeSubtree } from "./tree.ts";

export interface ReconcileReport {
  /** Attempts DBOS ended while the copy still ran: failed as JOB_LOST. */
  readonly lost: readonly string[];
  /** Workflows still queued or running for attempts the copy already ended: canceled. */
  readonly canceled: readonly string[];
}

const isActiveStatus = (status: string | undefined) =>
  status !== undefined && (ACTIVE_WORKFLOW_STATUSES as readonly string[]).includes(status);

export async function reconcile(core: EngineCore): Promise<ReconcileReport> {
  // The copy first, then DBOS: an attempt admitted in between is in neither list, so it is never judged lost.
  const copyActive = await core.database.transaction((tx) => store.activeAttempts(tx));
  const active = await core.client().listWorkflows({
    workflowName: ATTEMPT_WORKFLOW,
    status: [...ACTIVE_WORKFLOW_STATUSES],
    loadInput: false,
    loadOutput: false,
  });
  const activeIds = new Set(active.map((w) => w.workflowID));
  const lost: string[] = [];
  for (const attempt of copyActive) {
    if (activeIds.has(attempt.id)) continue;
    // Read again one by one: a workflow that started after the list was taken is still active.
    const status = await core.client().getWorkflow(attempt.id);
    if (isActiveStatus(status?.status)) continue;
    const failure = failureOf(core.errors, {
      code: "JOB_LOST",
      detail: status === undefined ? "workflow missing" : `workflow ${status.status}`,
    });
    const closed = await core.database.transaction((tx) =>
      closeSubtree(tx, attempt.job_id, attempt.attempt, { state: "FAILED", now: core.now(), failure }),
    );
    await cancelWorkflows(core, closed.workflows);
    if (closed.closed) lost.push(attempt.id);
  }
  const copyActiveIds = new Set(copyActive.map((a) => a.id));
  const unknown = [...activeIds].filter((id) => !copyActiveIds.has(id));
  const rows = await core.database.transaction((tx) => store.attemptsByIds(tx, unknown));
  const canceled = rows.filter((row) => isTerminal(row.state)).map((row) => row.id);
  await cancelWorkflows(core, canceled);
  if (lost.length > 0 || canceled.length > 0)
    core.logger.warn({ event: "jobs.reconciled", lost, canceled }, "reconciliation corrected attempts");
  return { lost, canceled };
}

/** The minute heartbeat: the worker row, and the health window's readings in the log (ADR-0014 §8, M7). */
export async function heartbeat(core: EngineCore, executorId: string, health?: HealthSampler): Promise<void> {
  await core.database.transaction((tx) => store.heartbeat(tx, executorId, core.now()));
  if (health !== undefined)
    core.logger.info({ event: "jobs.worker_health", executor_id: executorId, ...health.take() }, "worker health");
}

/** Runs each scanner in its own transaction; one failing does not stop the others, and the failures are thrown together. */
export async function runScanners(core: EngineCore, scanners: readonly MaintenanceScanner[]): Promise<void> {
  const failures: unknown[] = [];
  const now = core.now();
  for (const scanner of scanners) {
    try {
      await core.database.transaction((tx) => scanner.scan(tx, now));
    } catch (error) {
      core.logger.error(
        { event: "jobs.scanner_failed", scanner: scanner.name, err: error },
        "maintenance scanner failed",
      );
      failures.push(error);
    }
  }
  if (failures.length > 0) throw new AggregateError(failures, `${failures.length} maintenance scanner(s) failed`);
}
