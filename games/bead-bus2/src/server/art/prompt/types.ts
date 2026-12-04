// 提示词策略的合同（B2-0005 §3.3）：策略输入、扩写请求（平台 `texts.generate` 的参数，游戏只按类型名提交子 Job，所以
// 这里自己写一份形状）、校验与拼装的结果。
import type { PromptInput } from "./input.ts";
import type { ScenePlan } from "./plan.ts";

/** 已登记的策略名（`prompt_strategy` 参数的枚举；预留的 `pixel_model` 等未登记就不能选）。 */
export const PROMPT_STRATEGY_NAMES = ["llm_art_director", "llm_layered_contrast"] as const;
export type PromptStrategyName = (typeof PROMPT_STRATEGY_NAMES)[number];
/** 策略的中文名（画作属性枚举、参数选项与报告共用）。 */
export const PROMPT_STRATEGY_TITLES = {
  llm_art_director: "美术指导两步",
  llm_layered_contrast: "一步扩写",
} as const satisfies Readonly<Record<PromptStrategyName, string>>;

/** `texts.generate` 的参数（ADR-0019 §9）里本游戏用到的部分。 */
export interface TextsGenerateRequest {
  readonly messages: readonly { readonly role: "system" | "user"; readonly content: string }[];
  readonly output:
    | { readonly kind: "TEXT" }
    | { readonly kind: "JSON"; readonly name: string; readonly schema: Readonly<Record<string, unknown>> };
  readonly max_output_tokens: number;
  readonly reasoning_effort?: "none" | "low" | "medium" | "high" | "xhigh" | "max";
}

/** 校验并拼装的结果：合格时是最终提示词（与扩写计划），不合格时逐条中文原因（进 detail、报告与修正轮）。 */
export type PromptBuild =
  | { readonly ok: true; readonly prompt: string; readonly plan: ScenePlan }
  | { readonly ok: false; readonly reasons: readonly string[] };

export interface PromptStrategy {
  readonly name: PromptStrategyName;
  /** 改 system prompt、schema、物体数表、拼装、校验任一处即 +1。 */
  readonly version: number;
  /**
   * 两步策略的第一步（RS-15 `llm_art_director`）：先要一段文字构思（`output.kind` 为 TEXT），扩写时把构思原文交给
   * `expansion`。没有这一步的策略不写。
   */
  readonly brief?: (input: PromptInput) => TextsGenerateRequest;
  /**
   * 扩写请求（`texts.generate` 的参数）。`repair` 为上一轮不合格的原因，`brief` 为构思原文（没有构思一步时为 null）。
   */
  expansion(input: PromptInput, repair: readonly string[] | null, brief: string | null): TextsGenerateRequest;
  /** 校验扩写结果并拼最终提示词；纯函数。 */
  build(input: PromptInput, output: unknown): PromptBuild;
}
