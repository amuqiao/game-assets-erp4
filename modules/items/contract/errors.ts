// Error codes of the items module (ADR-0040 §2.3, ADR-0010): problem codes of its endpoints and service, and the
// reason codes of item and ladder `actions` (the same code serves both).
import { defineErrors } from "@erp4/platform";

export const ITEMS_ERRORS = defineErrors([
  { code: "PRODUCT_NOT_FOUND", status: 422, title: "产品不存在", retryable: false },
  {
    code: "PRODUCT_DEACTIVATED",
    status: 422,
    title: "产品已停用",
    hint: "产品已离开代码，不能再建件；它的件仍可查看",
    retryable: false,
  },
  { code: "ITEM_ATTRIBUTE_INVALID", status: 422, title: "属性不合产品声明", retryable: false },
  { code: "ITEM_CONTENT_INVALID", status: 422, title: "原件内容不合格", retryable: false },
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
  { code: "PRODUCT_HAS_NO_PLAYER", status: 422, title: "产品没有试玩器", retryable: false },
  { code: "GRADE_LADDER_NOT_OVERRIDDEN", status: 409, title: "阶梯没有运行时覆盖，已是代码默认", retryable: false },
]);
