// The audit resources (ADR-0040 §2.9, §1.6): the platform's fixed action set and the export formats as named enums, a
// record with its read-time `changes`, and the retention settings.
import { AUDIT_ACTIONS, ObjectRef, RequestSourceSchema } from "@erp4/platform";
import { z } from "zod";

export const AUDIT_EXPORT_FORMATS = ["CSV", "JSON"] as const;
export type AuditExportFormat = (typeof AUDIT_EXPORT_FORMATS)[number];

export const AuditActionSchema = z.enum(AUDIT_ACTIONS).meta({ id: "AuditAction" });
export const AuditExportFormatSchema = z.enum(AUDIT_EXPORT_FORMATS).meta({ id: "AuditExportFormat" });

/** One audited write; `changes` are computed on read from the before / after snapshots (JSON Pointer paths). */
export const AuditRecord = z
  .strictObject({
    id: z.string(),
    occurred_at: z.iso.datetime(),
    action: AuditActionSchema,
    object: ObjectRef,
    source: RequestSourceSchema,
    request_id: z.string(),
    job_id: z.string().nullable(),
    changes: z.array(z.strictObject({ path: z.string(), before: z.unknown(), after: z.unknown() })),
  })
  .meta({ id: "AuditRecord" });

/** `null` keeps records for ever; otherwise 7–3650 days. */
export const AuditSettings = z
  .strictObject({ retention_days: z.int32().min(7).max(3650).nullable() })
  .meta({ id: "AuditSettings" });
