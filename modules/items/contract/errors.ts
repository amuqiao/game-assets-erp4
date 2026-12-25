// Error codes of the items module (ADR-0040 §2.3, ADR-0010): problem codes of its endpoints and service, and the
// reason codes of item and ladder `actions` (the same code serves both), and the M5 ladder, export and dev codes.
import { defineErrors } from "@erp4/platform";

export const ITEMS_ERRORS = defineErrors([
  { code: "ITEM_REVIEW_CONFLICT", status: 409, title: "审核记录已变化，请刷新后重试", retryable: false },
  { code: "ITEM_REVIEW_FINAL", status: 409, title: "已采用的素材和竞品参考不能重新审核", retryable: false },
  { code: "ITEM_REVIEW_NOT_REQUIRED", status: 422, title: "这个产品不需要人工审核", retryable: false },
  { code: "ITEM_NOT_APPROVED", status: 422, title: "原料尚未经过人工采用", retryable: false },
  { code: "PRODUCT_NOT_FOUND", status: 422, title: "产品不存在", retryable: false },
  { code: "ITEM_ATTRIBUTE_INVALID", status: 422, title: "属性不合产品声明", retryable: false },
  { code: "ITEM_CONTENT_INVALID", status: 422, title: "原件内容不合格", retryable: false },
  { code: "ITEM_REPORT_INVALID", status: 422, title: "报告不合 ReportDocument", retryable: false },
  { code: "MEDIA_TYPE_NOT_ALLOWED", status: 422, title: "媒体类型不在产品允许的列表中", retryable: false },
  {
    code: "IMPORT_KEY_CONFLICT",
    status: 409,
    title: "导入键已用于内容不同的件",
    hint: "换一个导入键，或导入与已有件相同的内容",
    retryable: false,
  },
  { code: "ITEM_CONTENT_MISSING", status: 404, title: "原件不存在", retryable: false },
  { code: "ITEM_HAS_NO_REPORT", status: 404, title: "件没有报告", retryable: false },
  { code: "ITEM_DELETED", status: 409, title: "件已删除", retryable: false },
  { code: "ITEM_HAS_HOLDERS", status: 409, title: "件仍被引用", hint: "先处理列出的持有者", retryable: false },
  {
    code: "TRASH_ITEM_NONCOMPLIANT",
    status: 409,
    title: "件不合产品当前声明，不能恢复",
    hint: "声明改动确认后，进回收站的件按新声明判过",
    retryable: false,
  },
  { code: "PRODUCT_HAS_NO_PLAYER", status: 422, title: "产品没有试玩器", retryable: false },
  { code: "GRADE_NOT_ENABLED", status: 422, title: "这个产品未启用分级", retryable: false },
  { code: "GRADE_LADDER_NOT_OVERRIDDEN", status: 409, title: "阶梯没有运行时覆盖，已是代码默认", retryable: false },
  // Grade ladder editing (L3–L5, ADR-0023 §4; agent 裁决，M5).
  {
    code: "GRADE_LADDER_INVALID",
    status: 422,
    title: "档位阶梯不合产品声明",
    hint: "修改阶梯或回到代码默认",
    retryable: false,
  },
  { code: "GRADE_ID_TOMBSTONED", status: 422, title: "档位 id 删除过，不能复用", retryable: false },
  { code: "GRADE_ID_RESERVED", status: 422, title: "档位 id 是保留值（UNGRADED、PENDING）", retryable: false },
  {
    code: "GRADE_LIMIT_EXCEEDED",
    status: 422,
    title: "阶梯超过上限（50 档、每档 8 组、每组 20 条、共 2000 个值）",
    retryable: false,
  },
  {
    code: "GRADE_REFERENCED_BY_CURVE",
    status: 422,
    title: "缺少分配算子或导出器曲线引用的档位",
    retryable: false,
  },
  {
    code: "GRADE_LADDER_PENDING",
    status: 409,
    title: "产品的档位待判定",
    hint: "运行时阶梯已失效：修改阶梯或回到代码默认后再提交",
    retryable: false,
  },
  // Item export (I10, ADR-0040 §1.4): a Job failure only.
  {
    code: "ITEM_EXPORT_TOO_LARGE",
    status: null,
    title: "所选件的原件超过 512 MB",
    hint: "少选一些件再导出",
    retryable: false,
  },
  // The dev command `erp4 dev clear-items` (D1, ADR-0038 §2).
  { code: "DEV_CONFIRMATION_MISMATCH", status: 422, title: "确认文字与产品 id 不一致", retryable: false },
]);
