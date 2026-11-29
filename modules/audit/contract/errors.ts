// Error codes of the audit module (ADR-0040 §2.9, ADR-0021 §3).
import { defineErrors } from "@erp4/platform";

export const AUDIT_ERRORS = defineErrors([
  {
    code: "AUDIT_EXPORT_TOO_LARGE",
    status: 422,
    title: "导出的操作记录超过上限",
    hint: "缩小时间范围或加筛选条件后再导出",
    retryable: false,
  },
]);

export type AuditErrorCode = (typeof AUDIT_ERRORS)[number]["code"];
