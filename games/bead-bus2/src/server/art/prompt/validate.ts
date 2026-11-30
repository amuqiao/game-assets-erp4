// 扩写计划的游戏侧校验（B2-0005 §3.4.4，V1–V6）：OpenAI strict 管不到的规则（不支持 `uniqueItems`、`maxLength`，以及
// 层、点缀色、禁词、引用这类只有本游戏知道的规则）。每条不合格一句中文原因，进 detail、报告与修正轮的 `repair`。
import type { Layer, ScenePlan } from "./plan.ts";
import type { PromptInput } from "./types.ts";

export const SCENE_PROMPT_MAX = 700;
export const AVOID_ITEM_MAX = 60;
/** 禁词（整词，含复数）：不画脸、人、文字与标志。 */
export const BANNED_WORDS = /\b(face|eye|person|people|text|letter|word|number|logo|brand|sign)s?\b/gi;
const PRINTABLE_ASCII = /^[\x20-\x7e]+$/;

/** 点缀色上限 max(1, ⌊P/4⌋)（点缀色多了出关会冒出一堆单辆小车，B2-0005 §4）。 */
export const accentLimit = (colors: number) => Math.max(1, Math.floor(colors / 4));

const objectsOf = (plan: ScenePlan) => Object.values(plan.layers).flatMap((objects) => objects ?? []);

export function planProblems(input: PromptInput, plan: ScenePlan, layers: readonly Layer[]): string[] {
  const problems: string[] = [];
  const planned = plan.color_plan.map((c) => c.color);
  // V1 恰 P 种互不相同的颜色。
  const distinct = new Set(planned);
  if (distinct.size !== input.colors || planned.length !== input.colors) {
    const repeated = [...distinct].filter((c) => planned.indexOf(c) !== planned.lastIndexOf(c));
    problems.push(
      `V1 配色计划要恰好 ${input.colors} 种互不相同的颜色，实际 ${distinct.size} 种${repeated.length > 0 ? `（重复：${repeated.join("、")}）` : ""}`,
    );
  }
  // V2 物体颜色都在配色计划里。
  for (const object of objectsOf(plan)) {
    const outside = object.colors.filter((c) => !distinct.has(c));
    if (outside.length > 0)
      problems.push(`V2 物体「${object.name}」用了配色计划之外的颜色：${[...new Set(outside)].join("、")}`);
  }
  // V3 铺满时三层各至少 1 色。
  if (input.composition === "SCENE")
    for (const layer of layers)
      if (!plan.color_plan.some((c) => c.layer === layer)) problems.push(`V3 配色计划里 ${layer} 层没有颜色`);
  // V4 点缀色上限。
  const accents = plan.color_plan.filter((c) => c.role === "accent").length;
  if (accents > accentLimit(input.colors))
    problems.push(`V4 点缀色（accent）${accents} 个，最多 ${accentLimit(input.colors)} 个`);
  // V5 场景描述：长度、可打印 ASCII、禁词；avoid 每项长度。
  const scene = plan.scene_prompt;
  if (scene.length < 1 || scene.length > SCENE_PROMPT_MAX)
    problems.push(`V5 scene_prompt ${scene.length} 字符，要 1–${SCENE_PROMPT_MAX}`);
  if (scene.length > 0 && !PRINTABLE_ASCII.test(scene)) problems.push("V5 scene_prompt 只能含可打印 ASCII 字符");
  const banned = [...new Set([...scene.matchAll(BANNED_WORDS)].map((m) => m[0].toLowerCase()))];
  if (banned.length > 0) problems.push(`V5 scene_prompt 含禁词：${banned.join("、")}`);
  const longAvoid = plan.avoid.filter((a) => a.length > AVOID_ITEM_MAX);
  if (longAvoid.length > 0) problems.push(`V5 avoid 有 ${longAvoid.length} 项超过 ${AVOID_ITEM_MAX} 字符`);
  // V6 物体名不重复；overlaps 只引用本计划里的物体名。
  const names = objectsOf(plan).map((o) => o.name.trim().toLowerCase());
  const duplicated = [...new Set(names.filter((n, i) => names.indexOf(n) !== i))];
  if (duplicated.length > 0) problems.push(`V6 物体名重复：${duplicated.join("、")}`);
  const known = new Set(names);
  for (const object of objectsOf(plan)) {
    const unknown = object.overlaps.filter((o) => !known.has(o.trim().toLowerCase()));
    if (unknown.length > 0)
      problems.push(`V6 物体「${object.name}」的 overlaps 引用了计划里没有的物体：${unknown.join("、")}`);
  }
  return problems;
}
