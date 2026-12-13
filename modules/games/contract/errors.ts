// Error codes of the games module (ADR-0040 §1.4, ADR-0027 §8): game tools. An input that does not fit the tool's
// schema is the platform's INVALID_REQUEST (pointers under `/input`).
import { defineErrors } from "@erp4/platform";

export const GAMES_ERRORS = defineErrors([
  { code: "TOOL_NOT_FOUND", status: 404, title: "工具不存在或已移除", retryable: false },
  {
    code: "TOOL_FAILED",
    status: 500,
    title: "工具执行出错",
    hint: "工具对合法入参抛错是程序错误，按 detail 修工具代码",
    retryable: false,
  },
  {
    code: "PRODUCT_FROZEN",
    status: 422,
    title: "产品有待确认的变更，已冻结",
    hint: "到「产品与档位」页确认或处理该产品的变更计划；冻结期间不能受理、导入、放件，可查看与导出",
    retryable: false,
  },
  {
    code: "PRODUCT_PLAN_STALE",
    status: 409,
    title: "产品的变更计划已变化",
    hint: "刷新计划，核对变化后重新确认",
    retryable: false,
  },
  { code: "PRODUCT_NOT_PENDING", status: 409, title: "产品没有待确认的变更", retryable: false },
  {
    code: "TOOL_OUTPUT_INVALID",
    status: 500,
    title: "工具结果不合出参 schema",
    hint: "按 detail 的字段路径修工具代码或出参 schema",
    retryable: false,
  },
]);

export type GamesErrorCode = (typeof GAMES_ERRORS)[number]["code"];
