// 提示词策略（B2-0005 §3.3）：一个接口、按名登记的实现，同 B2-0010 §2 不可达策略的写法。`llm_expand` 默认，`template`
// 作对照基线，`llm_layered*` 与 `llm_art_director` 是层叠点缀的对比实验（RS-15）；其他（像素画模型、参考图等）未登记，参数枚举里没有就不能选。
import type { ThemeFields } from "../../theme.ts";
import type { ArtSize } from "../sizes.ts";
import { llmArtDirectorStrategy, llmLayeredContrastStrategy, llmLayeredStrategy } from "./layered.ts";
import { llmExpandStrategy, llmExpandT03Strategy } from "./llm-expand.ts";
import { PROMPT_PALETTE } from "./palette-names.ts";
import { templateStrategy } from "./template.ts";
import type { PromptInput, PromptStrategy, PromptStrategyName } from "./types.ts";

export * from "./layered.ts";
export * from "./llm-expand.ts";
export * from "./palette-names.ts";
export * from "./plan.ts";
export * from "./template.ts";
export * from "./types.ts";
export * from "./validate.ts";

export const PROMPT_STRATEGIES: Readonly<Record<PromptStrategyName, PromptStrategy>> = {
  llm_expand: llmExpandStrategy,
  llm_expand_t03: llmExpandT03Strategy,
  llm_layered: llmLayeredStrategy,
  llm_layered_contrast: llmLayeredContrastStrategy,
  llm_art_director: llmArtDirectorStrategy,
  template: templateStrategy,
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
