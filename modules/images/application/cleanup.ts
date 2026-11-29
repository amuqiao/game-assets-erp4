// Cleanup of evidence and of the ledger (ADR-0018 §4, ADR-0019 §3): a use case, not registered as a schedule yet (M5
// registers it per game once schedules exist). One transaction, two statements for evidence:
//   ① lock a batch of expired evidence FOR UPDATE SKIP LOCKED (Job admission locks evidence FOR SHARE: the two exclude
//     each other — a deleted piece is never bound by a new Job, a bound one is never deleted);
//   ② ask the engine which of them unfinished Jobs bind (`inputHolders`) and whether their root ended (`readJob`); the
//     rest lose their objects and rows.
// Then ledger rows that expired, never reached RECORDED and whose Job ended (UNKNOWN, IMAGE_LOST, bought-not-delivered
// images included) lose their objects and rows, once their evidence (if any) is gone.
import { isTerminal, type JobState } from "@erp4/jobs";
import type { Database, Logger } from "@erp4/platform";
import { evidenceKeys } from "./generate.ts";
import type { CallKey, CallStore, EvidenceStore, ImageObjects, ImagesJobs } from "./ports.ts";

export interface CleanupDeps {
  readonly database: Pick<Database, "transaction">;
  readonly calls: CallStore;
  readonly evidence: EvidenceStore;
  readonly objects: ImageObjects;
  readonly jobs: ImagesJobs;
  readonly now: () => Date;
  readonly logger: Logger;
}

export interface CleanupReport {
  /** Evidence rows deleted with their objects. */
  readonly evidence: number;
  /** Expired evidence kept: bound by an unfinished Job or its root still runs. */
  readonly kept: number;
  /** Ledger rows deleted with their objects. */
  readonly calls: number;
}

/** Rows handled per run; a backlog is worked off over several runs. */
const BATCH = 500;

const ended = (job: { readonly state: string } | undefined) => job === undefined || isTerminal(job.state as JobState);

export async function purgeExpiredImages(deps: CleanupDeps): Promise<CleanupReport> {
  return deps.database.transaction(async (tx) => {
    const now = deps.now();
    // ① and ②: evidence.
    const expired = await deps.evidence.lockExpired(tx, now, BATCH);
    const held = new Set(
      (
        await deps.jobs.inputHolders(
          tx,
          "EVIDENCE",
          expired.map((e) => e.id),
        )
      ).map((h) => h.ref_id),
    );
    const doomed: string[] = [];
    for (const row of expired) {
      if (held.has(row.id)) continue;
      if (!ended(await deps.jobs.readJob(tx, row.root_job_id))) continue;
      const keys = evidenceKeys(row.game_id, row.id);
      await deps.objects.delete(keys.image);
      await deps.objects.delete(keys.response);
      doomed.push(row.id);
    }
    await deps.evidence.remove(tx, doomed);

    // The ledger: rows past expiry that never reached RECORDED, their Job ended and no evidence left.
    const removable: CallKey[] = [];
    for (const call of await deps.calls.lockExpired(tx, now, BATCH)) {
      if (!ended(await deps.jobs.readJob(tx, call.job_id))) continue;
      if ((await deps.evidence.ofCall(tx, call)) !== undefined) continue;
      if (call.image_key !== null) await deps.objects.delete(call.image_key);
      if (call.response_key !== null) await deps.objects.delete(call.response_key);
      removable.push({ job_id: call.job_id, seq: call.seq });
    }
    await deps.calls.remove(tx, removable);
    const report = { evidence: doomed.length, kept: expired.length - doomed.length, calls: removable.length };
    deps.logger.info({ event: "images.cleanup", ...report }, "image evidence and ledger cleaned");
    return report;
  });
}
