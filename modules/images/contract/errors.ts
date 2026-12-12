// Error codes of the images module (ADR-0040 §1.4, §2.4, ADR-0019 §7, ADR-0018 §2): problem codes of its endpoints and
// of Job admission, and the failure codes of `images.generate` (status null). EVIDENCE_EXPIRED serves both: 410 on
// M2 and the failure of a Job that reads cleaned-up evidence (one code, one status). COST_UNKNOWN and JOB_TIMEOUT are
// the engine's, not repeated.
import { defineErrors } from "@erp4/platform";

export const IMAGES_ERRORS = defineErrors([
  // Endpoint and admission problems.
  {
    code: "IMAGE_PROVIDER_NOT_SET",
    status: 422,
    title: "本游戏还没有选择生图供应商",
    hint: "在算子页的生图一节选择供应商",
    retryable: false,
  },
  { code: "IMAGE_MODEL_UNKNOWN", status: 422, title: "该供应商没有这个模型", retryable: false },
  {
    code: "IMAGE_MODEL_UNSUPPORTED",
    status: 422,
    title: "所选模型不支持这次请求",
    hint: "参考张数或透明背景超出模型能力（ADR-0042 §6）：在生图设置里换模型，或减少参考",
    retryable: false,
  },
  {
    code: "IMAGE_REFERENCE_NOT_GRANTED",
    status: 422,
    title: "参考图不在本根 Job 的输入里",
    hint: "生图只能发送根 Job 受理时绑定的参考（画风的参考图）：在游戏代码里先 readInput 取摘要",
    retryable: false,
  },
  {
    code: "IMAGE_REFERENCE_MEDIA_TYPE",
    status: 422,
    title: "参考件不是 PNG 图片",
    hint: "参考通道只发 PNG（ADR-0042 §6）：被并入的来源件须是 image/png",
    retryable: false,
  },
  {
    code: "IMAGE_REFERENCE_MISSING",
    status: 422,
    title: "参考图的原件已不在",
    hint: "参考件的原件在发送前读不到或摘要不符：重新受理（参考件须在库）",
    retryable: false,
  },
  {
    code: "IMAGE_PROVIDER_NOT_CONFIGURED",
    status: 422,
    title: "该供应商没有配置密钥",
    hint: "在 .env 设置 ERP4_OPENAI_API_KEY 后重启",
    retryable: false,
  },
  {
    code: "EVIDENCE_EXPIRED",
    status: 410,
    title: "证据已过期清理",
    hint: "证据保留 7 天，请重新生成",
    retryable: false,
  },
  // Failure codes of images.generate.
  {
    // The provider refused (4xx but 408): nothing was spent; the ledger row is REJECTED and a later attempt may send
    // again (ADR-0019 §3). Retryable: rate limits and transient refusals are worth another attempt.
    code: "IMAGE_PROVIDER_REJECTED",
    status: null,
    title: "生图供应商拒绝了请求",
    hint: "未产生费用；检查提示词或稍后重试",
    retryable: true,
  },
  {
    code: "IMAGE_IN_FLIGHT",
    status: null,
    title: "上一次尝试的生图请求仍在途",
    hint: "稍后重试",
    retryable: true,
  },
  {
    code: "IMAGE_LOST",
    status: null,
    title: "已购买的图丢失",
    hint: "费用已记录；需要重新生成",
    retryable: false,
  },
  {
    code: "IMAGE_SEND_DEFERRED",
    status: null,
    title: "worker 停机中，未发送生图请求",
    hint: "可以重试",
    retryable: true,
  },
  {
    code: "IMAGE_CORRUPT",
    status: null,
    title: "收到的图不合格",
    hint: "费用已记录；可重新生成",
    retryable: false,
  },
  {
    code: "IMAGE_PURCHASE_HALTED",
    status: null,
    title: "同一生产里已有花费不明的生图，已停止购买",
    hint: "核对供应商账单后再决定是否重做",
    retryable: false,
  },
  // Failure codes of images.match (ADR-0019 §16).
  {
    code: "IMAGE_MATCH_INPUT_INVALID",
    status: null,
    title: "图文匹配的输入不合法",
    hint: "看详情：图不是合法 PNG、超过大小，或某条标签超过模型的 token 上限",
    retryable: false,
  },
  {
    code: "IMAGE_MATCHER_UNAVAILABLE",
    status: null,
    title: "图文匹配模型不可用",
    hint: "运行 ./run.sh models 下载模型后重试",
    retryable: true,
  },
]);

export type ImagesErrorCode = (typeof IMAGES_ERRORS)[number]["code"];
