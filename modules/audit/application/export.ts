// U2 (ADR-0021 §3; ADR-0016 §2, the one exception to "commit before the response"): in a REPEATABLE READ READ ONLY
// snapshot, count first — over the bound refuses with AUDIT_EXPORT_TOO_LARGE before the sink is opened (no header, no
// byte) — then read keyset batches in (occurred_at, id) order from the same snapshot and write each as it comes, so
// the file holds exactly what was counted. Any failure (a query, the statement or idle timeout, the client gone)
// throws out of here: the caller's transaction rolls back and the caller destroys the response instead of ending it.
import { AppError, type AuditRecordFilter, auditRecordsAfter, countAuditRecords, type Tx } from "@erp4/platform";
import type { AuditExportFormat } from "../contract/schemas.ts";
import { exportWriter } from "./export-format.ts";
import type { ExportSnapshot, SnapshotLimits } from "./ports.ts";
import { recordView } from "./records.ts";

export interface ExportDeps {
  readonly snapshot: ExportSnapshot;
  readonly limits: SnapshotLimits;
  /** Most records one export may hold. */
  readonly max_records: number;
  /** Records read and written per batch. */
  readonly batch_size: number;
}

/** Where the file goes: opened once the bound is checked, then written with backpressure. */
export interface ExportSink {
  open(): void;
  /** Resolves when the sink takes more; rejects when it can take nothing more (the client went away). */
  write(chunk: string): Promise<void>;
}

/** Writes the export into `sink`; returns how many records it held. */
export async function exportRecords(
  tx: Tx,
  deps: ExportDeps,
  filter: AuditRecordFilter,
  format: AuditExportFormat,
  sink: ExportSink,
): Promise<number> {
  return deps.snapshot.run(tx, deps.limits, async () => {
    const total = await countAuditRecords(tx, filter);
    if (total > deps.max_records)
      throw new AppError("AUDIT_EXPORT_TOO_LARGE", { detail: `${total} > ${deps.max_records}` });
    const writer = exportWriter(format);
    sink.open();
    await sink.write(writer.open());
    let written = 0;
    let afterId: string | null = null;
    for (;;) {
      const rows = await auditRecordsAfter(tx, filter, afterId, deps.batch_size);
      if (rows.length === 0) break;
      await sink.write(writer.batch(rows.map(recordView), written === 0));
      written += rows.length;
      afterId = rows[rows.length - 1]?.id ?? null;
      if (rows.length < deps.batch_size) break;
    }
    await sink.write(writer.close());
    return written;
  });
}
