// Error codes of the texts module (ADR-0019 §10, ADR-0040 §2.4a): problem codes of its endpoints and of Job admission,
// and the failure codes of `texts.generate` (status null). TEXT_PROVIDER_NOT_CONFIGURED serves both: 422 on X2 and
// at admission, and the failure of an execution whose account is gone. JOB_TIMEOUT and JOB_CANCELED are the engine's.
import { defineErrors } from "@erp4/platform";

export const TEXTS_ERRORS = defineErrors([
  // Endpoint and admission problems.
  {
    code: "TEXT_PROVIDER_NOT_SET",
    status: 422,
    title: "本游戏还没有选择文本模型供应商",
    hint: "在算子页的文本模型一节选择供应商",
    retryable: false,
  },
  { code: "TEXT_MODEL_UNKNOWN", status: 422, title: "该供应商没有这个文本模型", retryable: false },
  {
    code: "TEXT_PROVIDER_NOT_CONFIGURED",
    status: 422,
    title: "该文本模型供应商没有配置密钥",
    hint: "在 .env 设置 ERP4_OPENAI_API_KEY 后重启",
    retryable: false,
  },
  {
    code: "TEXT_PARAM_UNSUPPORTED",
    status: 422,
    title: "参数与文本模型的能力不符",
    hint: "看详情：推理强度不在模型支持的取值里，或在推理强度不是 none 时传了 temperature / top_p",
    retryable: false,
  },
  // Failure codes of texts.generate.
  {
    // The provider refused (4xx but 408). Retryable: rate limits and transient refusals are worth another request.
    code: "TEXT_PROVIDER_REJECTED",
    status: null,
    title: "文本模型供应商拒绝了请求",
    hint: "检查参数或稍后重试",
    retryable: true,
  },
  {
    code: "TEXT_PROVIDER_UNAVAILABLE",
    status: null,
    title: "文本模型供应商暂时不可用",
    hint: "超时、网络错误或供应商 5xx；可以重试",
    retryable: true,
  },
  {
    // A response came but cannot be used; the detail is only the reason (INCOMPLETE / REFUSED / NOT_JSON / MALFORMED),
    // never the model's text. Retrying sends a new request, which may answer differently.
    code: "TEXT_OUTPUT_INVALID",
    status: null,
    title: "文本模型的输出不可用",
    hint: "看详情：截断（INCOMPLETE）、拒答（REFUSED）、不是 JSON（NOT_JSON）或响应形状不对（MALFORMED）；重试会重新请求",
    retryable: true,
  },
]);

export type TextsErrorCode = (typeof TEXTS_ERRORS)[number]["code"];
