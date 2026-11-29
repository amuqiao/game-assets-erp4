// Public contract of the audit module (pure declarations): its id, errors and resource schemas. Records are written
// through the platform's port (`audit.record`, ADR-0021 §1); this module serves U1–U4 and owns the retention settings
// and their clean-up Job (ADR-0012 §1; agent 裁决，M5).
export const AUDIT_MODULE_ID = "audit";

export { AUDIT_ERRORS, type AuditErrorCode } from "./errors.ts";
export {
  AUDIT_EXPORT_FORMATS,
  AuditActionSchema,
  type AuditExportFormat,
  AuditExportFormatSchema,
  AuditRecord,
  AuditSettings,
} from "./schemas.ts";
