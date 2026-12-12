// Error codes of the trash module (ADR-0040 §2.8, ADR-0020): per-entry problems of restore and purge batches and the
// reason codes of an entry's `actions`.
import { defineErrors } from "@erp4/platform";

export const TRASH_ERRORS = defineErrors([
  {
    code: "TRASH_GENERATION_MISMATCH",
    status: 409,
    title: "删除代次不符",
    hint: "对象在你看到之后又被恢复或删除过：刷新回收站后再操作",
    retryable: false,
  },
  {
    code: "TRASH_SOURCE_MISSING",
    status: 409,
    title: "来源件在回收站中",
    hint: "先恢复它的来源件（可在同一批里一起恢复）",
    retryable: false,
  },
  {
    code: "TRASH_SOURCE_PURGED",
    status: 409,
    title: "恢复必需的来源件已永久清除",
    hint: "这件离不开那件来源（产品声明了恢复约束），来源已清除，只能重新生产",
    retryable: false,
  },
  { code: "TRASH_NOT_DELETED", status: 409, title: "对象不在回收站中", retryable: false },
]);

export type TrashErrorCode = (typeof TRASH_ERRORS)[number]["code"];
