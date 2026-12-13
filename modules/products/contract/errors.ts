// Error codes of the products module (ADR-0043, ADR-0040 G13). PRODUCT_NOT_PENDING, PRODUCT_PLAN_STALE and
// PRODUCT_FROZEN are the games module's, PRODUCT_NOT_FOUND and ITEM_CONTENT_MISSING the items module's.
import { defineErrors } from "@erp4/platform";

export const PRODUCTS_ERRORS = defineErrors([
  {
    code: "PRODUCT_APPLY_BLOCKED",
    status: 409,
    title: "产品还有东西挂着，不能执行变更",
    hint: "按 holders 处理：等未结束的 Job 跑完或取消、先处理下游派生件、撤回已发布的册，再确认",
    retryable: false,
  },
  {
    code: "PRODUCT_BACKFILL_INVALID",
    status: 422,
    title: "回填值不合声明",
    hint: "只给新增必填的 GIVEN 属性回填，值要合属性的类型与约束；MEASURED 属性由平台从原件量出，不接受回填",
    retryable: false,
  },
]);

export type ProductsErrorCode = (typeof PRODUCTS_ERRORS)[number]["code"];
