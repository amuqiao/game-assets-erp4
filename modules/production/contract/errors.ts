// Error codes of the production module: failures of production Jobs (ADR-0025 §1).
import { defineErrors } from "@erp4/platform";

export const PRODUCTION_ERRORS = defineErrors([
  {
    code: "PRODUCTION_OUTPUT_INVALID",
    status: null,
    title: "产出不合产品声明",
    hint: "件数、媒体类型或内容校验不过，属于游戏代码问题",
    retryable: false,
  },
]);
