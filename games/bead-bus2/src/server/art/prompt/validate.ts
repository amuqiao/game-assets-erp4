// 扩写计划的游戏侧校验（B2-0005 §3.4.4，V1–V6）：OpenAI strict 管不到的规则（不支持 `uniqueItems`、`maxLength`，以及
// 层、点缀色、引用这类只有本游戏知道的规则；不设禁词，用户 2026-12-04：「不设禁词」）。每条不合格一句中文原因，进 detail、报告与修正轮的 `repair`。
import { type Layer, plannedColors, type ScenePlan } from "./plan.ts";
import type { PromptInput } from "./types.ts";

export const SCENE_PROMPT_MAX = 700;
const PRINTABLE_ASCII = /^[\x20-\x7e]+$/;

/** 点缀色上限 max(1, ⌊P/4⌋)（点缀色多了出关会冒出一堆单辆小车，B2-0005 §4）。 */
export const accentLimit = (colors: number) => Math.max(1, Math.floor(colors / 4));

/**
 * Only V1, V3, V4 and V5 fail a plan. Object colors outside the color plan and object names (duplicates, overlaps that
 * name no object) are not checked: assembly ignores object colors and drops overlaps it cannot resolve.
 */
export function planProblems(input: PromptInput, plan: ScenePlan, layers: readonly Layer[]): string[] {
  const problems: string[] = [];
  // V1 at least the size's color floor of distinct planned colors (repeats across layers are deduplicated).
  const distinct = plannedColors(plan).length;
  if (distinct < input.size.colors.min)
    problems.push(`V1 配色计划去重后 ${distinct} 种颜色，少于该尺寸的下限 ${input.size.colors.min} 种`);
  // V3 a scene gives every layer at least one color.
  if (input.composition === "SCENE")
    for (const layer of layers)
      if (!plan.color_plan.some((c) => c.layer === layer)) problems.push(`V3 配色计划里 ${layer} 层没有颜色`);
  // V4 accent limit.
  const accents = plan.color_plan.filter((c) => c.role === "accent").length;
  if (accents > accentLimit(input.colors))
    problems.push(`V4 点缀色（accent）${accents} 个，最多 ${accentLimit(input.colors)} 个`);
  // V5 scene prompt: length and printable ASCII.
  const scene = plan.scene_prompt;
  if (scene.length < 1 || scene.length > SCENE_PROMPT_MAX)
    problems.push(`V5 scene_prompt ${scene.length} 字符，要 1–${SCENE_PROMPT_MAX}`);
  if (scene.length > 0 && !PRINTABLE_ASCII.test(scene)) problems.push("V5 scene_prompt 只能含可打印 ASCII 字符");
  return problems;
}

/** 画法与点缀每条的长度上限。 */
export const LOOK_MAX = 100;

/** V7（层叠计划）：每个物体的画法与每条点缀非空、不超长、可打印 ASCII。 */
export function layeredProblems(plan: ScenePlan): string[] {
  const problems: string[] = [];
  const texts = [
    ...Object.values(plan.layers)
      .flatMap((objects) => objects ?? [])
      .map((o) => ({ label: `物体「${o.name}」的 look`, text: o.look ?? "" })),
    ...(plan.accents ?? []).map((text, i) => ({ label: `accents[${i}]`, text })),
  ];
  for (const { label, text } of texts) {
    if (text.trim().length < 1 || text.length > LOOK_MAX)
      problems.push(`V7 ${label} ${text.length} 字符，要 1–${LOOK_MAX}`);
    else if (!PRINTABLE_ASCII.test(text)) problems.push(`V7 ${label} 只能含可打印 ASCII 字符`);
  }
  return problems;
}
