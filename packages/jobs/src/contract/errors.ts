// The engine's error codes (ADR-0040 §1.4, §2.2). Codes with a null status only appear as a Job failure.
import { defineErrors } from "@erp4/platform";

export const JOBS_ERRORS = defineErrors([
  // Failure codes of an attempt.
  {
    code: "JOB_BASIS_CHANGED",
    status: null,
    title: "执行依据已变",
    hint: "游戏代码已更新，请以此参数再生产",
    retryable: false,
  },
  { code: "JOB_LOST", status: null, title: "执行中断", hint: "可以重试", retryable: true },
  { code: "JOB_TIMEOUT", status: null, title: "执行超时", hint: "可以重试", retryable: true },
  { code: "JOB_CHILD_FAILED", status: null, title: "子任务失败", retryable: true },
  // The code a canceled child carries in its parent's wait outcome (`ChildOutcome`); never an attempt's failure.
  { code: "JOB_CANCELED", status: null, title: "子任务已取消", retryable: true },
  {
    code: "JOB_CHILD_MISMATCH",
    status: null,
    title: "子任务参数与上次不一致",
    hint: "编排里有不确定的参数，请以此参数再生产",
    retryable: false,
  },
  // Raised by the module that registered the type (reading an input, ending a batch); generic over every type.
  {
    code: "JOB_INPUT_MISSING",
    status: null,
    title: "输入已不存在",
    hint: "输入的原件已被清除或与登记的摘要不符，请换输入后重新生产",
    retryable: false,
  },
  {
    code: "JOB_BATCH_ENTRY_FAILED",
    status: null,
    title: "批量有条目失败",
    hint: "重试只补跑失败的条目",
    retryable: true,
  },
  { code: "COST_UNKNOWN", status: null, title: "花费不明", hint: "核对供应商账单后再决定是否重做", retryable: false },
  // Refusals of the engine's operations.
  { code: "JOB_TYPE_NOT_FOUND", status: 422, title: "Job 类型不存在", retryable: false },
  { code: "JOB_TYPE_NOT_SUBMITTABLE", status: 422, title: "该类型不能直接提交", retryable: false },
  { code: "JOB_NOT_RETRYABLE", status: 409, title: "不能重试", retryable: false },
  { code: "JOB_RETRY_SCHEDULED", status: 409, title: "定时提交的 Job 由下次到点补上", retryable: false },
  {
    code: "JOB_RETRY_BASIS_CHANGED",
    status: 409,
    title: "游戏代码已更新",
    hint: "以此参数再生产",
    retryable: false,
  },
  { code: "JOB_NODE_NOT_IN_CHAIN", status: 422, title: "所选节点不在失败链上", retryable: false },
  { code: "JOB_ALREADY_FINISHED", status: 409, title: "Job 已结束", retryable: false },
  { code: "JOB_NOT_CANCELABLE", status: 409, title: "只能取消根 Job", retryable: false },
  { code: "JOB_NOT_HANDLEABLE", status: 409, title: "只能标记失败的根 Job", retryable: false },
]);

export type JobsErrorCode = (typeof JOBS_ERRORS)[number]["code"];
