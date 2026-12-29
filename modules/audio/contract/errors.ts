// Error codes of the audio module (ADR-0040 §2.4b, ADR-0042 §7, ADR-0019 §7 by analogy): problem codes of its
// endpoints and of Job admission, and the failure codes of `audio.generate` (status null). The 410 for missing
// evidence is the images module's `EVIDENCE_EXPIRED` (one code, one status). COST_UNKNOWN and JOB_TIMEOUT are the
// engine's, not repeated.
import { defineErrors } from "@erp4/platform";

export const AUDIO_ERRORS = defineErrors([
  // Endpoint and admission problems.
  {
    code: "AUDIO_PROVIDER_NOT_SET",
    status: 422,
    title: "本游戏还没有选择音频供应商",
    hint: "在算子页的音频一节为音效、音乐与语音选供应商与模型（该类型的一对不能为空）",
    retryable: false,
  },
  { code: "AUDIO_MODEL_UNKNOWN", status: 422, title: "该供应商没有这个模型", retryable: false },
  {
    code: "AUDIO_MODEL_UNSUPPORTED",
    status: 422,
    title: "所选模型不支持这次请求",
    hint: "要的类型、时长、参考张数或参数超出模型能力（ADR-0042 §7）：在音频设置里换模型，或改请求",
    retryable: false,
  },
  {
    code: "AUDIO_PROMPT_TOO_LONG",
    status: 422,
    title: "提示词超过所选模型的上限",
    hint: "缩短提示词，或在音频设置里换模型",
    retryable: false,
  },
  {
    code: "AUDIO_PROVIDER_NOT_CONFIGURED",
    status: 422,
    title: "该供应商没有配置密钥",
    hint: "在 .env 设置 ERP4_GEMINI_API_KEY 后重启",
    retryable: false,
  },
  // Failure codes of audio.generate.
  {
    // The provider refused (4xx but 408): nothing was spent; the ledger row is REJECTED and a later attempt may send
    // again (ADR-0019 §3).
    code: "AUDIO_PROVIDER_REJECTED",
    status: null,
    title: "音频供应商拒绝了请求",
    hint: "未产生费用；检查提示词或稍后重试",
    retryable: true,
  },
  {
    code: "AUDIO_IN_FLIGHT",
    status: null,
    title: "上一次尝试的音频请求仍在途",
    hint: "稍后重试",
    retryable: true,
  },
  {
    code: "AUDIO_LOST",
    status: null,
    title: "已购买的音频丢失",
    hint: "费用已记录；需要重新生成",
    retryable: false,
  },
  {
    code: "AUDIO_SEND_DEFERRED",
    status: null,
    title: "worker 停机中，未发送音频请求",
    hint: "可以重试",
    retryable: true,
  },
  {
    // The response came (money spent) without an audio part: the spending is certain and counts for the breaker.
    code: "AUDIO_NO_OUTPUT",
    status: null,
    title: "供应商的响应里没有音频",
    hint: "费用已记录；可重新生成",
    retryable: false,
  },
  {
    code: "AUDIO_PURCHASE_HALTED",
    status: null,
    title: "同一生产里已有花费不明的音频，已停止购买",
    hint: "核对供应商账单后再决定是否重做",
    retryable: false,
  },
  {
    // Raised by the game's normalising step (`@erp4/sdk/audio`), registered here with the other audio codes.
    code: "AUDIO_SILENT",
    status: null,
    title: "音频片段没有可用声音",
    hint: "请调整截取起点或长度，或更换音源",
    retryable: false,
  },
]);

export type AudioErrorCode = (typeof AUDIO_ERRORS)[number]["code"];
