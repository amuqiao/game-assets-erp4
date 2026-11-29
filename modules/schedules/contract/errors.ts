// Error codes of the schedules module (ADR-0040 §2.6, ADR-0017): problems of its endpoints and the reason codes of a
// schedule's `actions` (the same code serves both, ADR-0010). SCHEDULE_DEFINITION_INVALID is also the configuration
// checker's code (Y2).
import { defineErrors } from "@erp4/platform";

export const SCHEDULES_ERRORS = defineErrors([
  {
    code: "SCHEDULE_JOB_TYPE_NOT_SCHEDULABLE",
    status: 422,
    title: "该 Job 类型不能定时提交",
    hint: "定时只能提交公开的、不是对象动作的 Job 类型",
    retryable: false,
  },
  { code: "SCHEDULE_RULE_INVALID", status: 422, title: "执行规则无效", retryable: false },
  { code: "SCHEDULE_CONDITION_INVALID", status: 422, title: "执行条件无效", retryable: false },
  {
    code: "SCHEDULE_SYSTEM_READONLY",
    status: 409,
    title: "系统定时只读",
    hint: "只能暂停、恢复或立即执行",
    retryable: false,
  },
  { code: "SCHEDULE_FINISHED", status: 409, title: "定时已结束", hint: "已结束的定时只能删除", retryable: false },
  { code: "SCHEDULE_ALREADY_PAUSED", status: 409, title: "定时已暂停", retryable: false },
  { code: "SCHEDULE_NOT_PAUSED", status: 409, title: "定时未暂停", retryable: false },
  {
    code: "SCHEDULE_DEFINITION_INVALID",
    status: 422,
    title: "定时的 Job 定义已失效",
    hint: "Job 类型已不存在、不再公开或参数不合当前声明：修改定时后再恢复",
    retryable: false,
  },
]);

export type SchedulesErrorCode = (typeof SCHEDULES_ERRORS)[number]["code"];
