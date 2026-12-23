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
    code: "GAME_NOT_RETIRED",
    status: 409,
    title: "游戏仍在代码里，不能下线",
    hint: "下线只处理代码里不再声明的游戏；这个游戏又出现在代码里了",
    retryable: false,
  },
  {
    code: "GAME_RETIREMENT_STALE",
    status: 409,
    title: "下线计划已变化",
    hint: "刷新下线计划，核对变化后重新确认",
    retryable: false,
  },
  { code: "GAME_RETIREMENT_RUNNING", status: 409, title: "这个游戏的下线正在执行", retryable: false },
  {
    code: "GAME_RETIRE_RESIDUE",
    status: 500,
    title: "游戏下线后仍有残留数据",
    hint: "按 detail 列出的表或对象前缀排查（多半是被取消的 Job 迟到写入），确认后在 Job 详情里重试",
    retryable: false,
  },
  {
    code: "GAME_UPGRADE_CHANGED",
    status: 409,
    title: "升级步骤已变更或已不在声明里",
    hint: "代码在 Job 提交后改过；按新代码重启 api，会按新摘要重新提交",
    retryable: false,
  },
  {
    code: "TOOL_OUTPUT_INVALID",
    status: 500,
    title: "工具结果不合出参 schema",
    hint: "按 detail 的字段路径修工具代码或出参 schema",
    retryable: false,
  },
]);

export type GamesErrorCode = (typeof GAMES_ERRORS)[number]["code"];
