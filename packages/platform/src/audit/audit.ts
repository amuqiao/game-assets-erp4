// The audit port (ADR-0021 §1): a write use case calls `audit.record(tx, …)` in its own transaction, so the record and
// the write commit or roll back together. Who acted comes from the ambient request context; the query API comes later.
import { connOf } from "../connection/index.ts";
import { requireContext } from "../context/request-context.ts";
import type { Tx } from "../db/tx.ts";
import { newId } from "../ids.ts";
import type { AuditAction } from "../shared/enums.ts";
import type { ObjectRef } from "../shared/schemas.ts";
import { auditRecords } from "./table.ts";

/** A JSON object of business fields (no large fields, no binary). */
export type BusinessSnapshot = Readonly<Record<string, unknown>>;

export interface AuditEntry {
  readonly object: ObjectRef;
  readonly action: AuditAction;
  /** The object's business fields before the write; absent for creations. */
  readonly before?: BusinessSnapshot;
  /** The object's business fields after the write; absent for deletions. */
  readonly after?: BusinessSnapshot;
}

export interface Audit {
  record(tx: Tx, entry: AuditEntry): Promise<void>;
}

/**
 * The audit writing into `audit.records`. The context must name a source (writes always do: `X-Client` is required on
 * write requests, Jobs and start-up tasks set theirs); a write without one is a wiring bug and throws.
 */
export function createAudit(): Audit {
  return {
    async record(tx, entry) {
      const context = requireContext();
      if (context.source === undefined) throw new Error("An audited write needs a request source in its context");
      await connOf(tx)
        .db.insert(auditRecords)
        .values({
          id: newId(),
          game_id: context.game_id ?? null,
          request_id: context.request_id,
          source: context.source,
          job_id: context.job_id ?? null,
          object_kind: entry.object.kind,
          object_id: entry.object.id,
          object_name: entry.object.name,
          action: entry.action,
          before: entry.before ?? null,
          after: entry.after ?? null,
        });
    },
  };
}
