// 提示词策略（B2-0005 §3.3）：一个接口、按名登记的实现，同 B2-0010 §2 不可达策略的写法。`llm_art_director` 默认，
// `llm_layered_contrast` 少一步构思（RS-15 §6 对比后保留的两个）；其他（像素画模型、参考图等）未登记，参数枚举里没有就不能选。
import type { ThemeFields } from "../../theme.ts";
import type { ArtSize } from "../sizes.ts";
import { llmArtDirectorStrategy, llmLayeredContrastStrategy } from "./expand.ts";
import type { PromptInput } from "./input.ts";
import { PROMPT_PALETTE } from "./palette-names.ts";
import type { PromptStrategy, PromptStrategyName } from "./types.ts";

export * from "./expand.ts";
export * from "./input.ts";
export * from "./palette-names.ts";
export * from "./plan.ts";
export * from "./types.ts";
export * from "./validate.ts";

export const PROMPT_STRATEGIES: Readonly<Record<PromptStrategyName, PromptStrategy>> = {
  llm_layered_contrast: llmLayeredContrastStrategy,
  llm_art_director: llmArtDirectorStrategy,
};

/** 策略输入：主题、预设、构图、P（颜色区间上限，R43）与 25 色调色板。 */
export function planInput(theme: ThemeFields, size: ArtSize): PromptInput {
  return {
    theme: { title: theme.title, subject_en: theme.subject_en, style_hint: theme.style_hint ?? null },
    size,
    composition: size.composition,
    colors: size.colors.max,
    palette: PROMPT_PALETTE,
  };
}
