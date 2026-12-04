// 测试辅助：按策略输入造一份合格的扩写计划（每层取下限个物体、按层轮流分配前 P 种调色板色、不用点缀色、每个物体一句
// 画法、至多两条点缀且不超过该尺寸的条数上限），以及
// `texts.generate` 子 Job 的成功结果。
import { ACCENT_COUNTS, layersOf, OBJECT_COUNTS, type PromptInput, type ScenePlan } from "../../../src/server/index.ts";

const ROLES = ["main", "shade", "outline", "highlight"] as const;

export function validPlan(input: PromptInput): ScenePlan {
  const layers = layersOf(input);
  const colors = input.palette.slice(0, input.colors).map((c) => c.name);
  const colorPlan = colors.map((color, k) => ({
    color,
    layer: layers[k % layers.length] as (typeof layers)[number],
    role: ROLES[Math.floor(k / layers.length) % ROLES.length] as string,
  }));
  const parts = input.composition === "SUBJECT" ? 2 : 1;
  const plan: ScenePlan = {
    layers: Object.fromEntries(
      layers.map((layer) => {
        const [min] = OBJECT_COUNTS[input.size.key][layer] as readonly [number, number];
        const mine = colorPlan.filter((c) => c.layer === layer).map((c) => c.color);
        return [
          layer,
          Array.from({ length: min }, (_, i) => ({
            name: `${layer} object ${i + 1}`,
            position: "center",
            size: "large",
            colors: (mine.length >= parts ? mine : colors).slice(0, parts),
            overlaps: [],
            look: `${layer} pattern ${i + 1} in clumps of two blues`,
          })),
        ];
      }),
    ),
    color_plan: colorPlan,
    accents: ["lit windows in the tower", "two red buoys"].slice(0, ACCENT_COUNTS[input.size.key][1]),
    scene_prompt: "A tall lighthouse stands in front of rolling hills under a wide evening sky.",
  };
  return plan;
}

/** `texts.generate` 成功时的子 Job 结果（ADR-0019 §9）。 */
export const textsResult = (output: unknown) => ({
  text: JSON.stringify(output),
  output,
  model: "fake-schema",
  finish: "COMPLETED",
  usage: { input_tokens: 500, cached_input_tokens: 0, output_tokens: 300, reasoning_tokens: 100 },
});

/** `texts.generate` 文字输出（构思）成功时的子 Job 结果。 */
export const textsTextResult = (text: string) => ({
  text,
  output: null,
  model: "fake-schema",
  finish: "COMPLETED",
  usage: { input_tokens: 400, cached_input_tokens: 0, output_tokens: 200, reasoning_tokens: 50 },
});

/** 生成主题的 `texts.generate` 替身输出：按 user 消息里的条目逐条写一个合格主题。 */
export function writtenThemesFor(params: { readonly messages?: unknown }) {
  const user = (params.messages as { content: string }[] | undefined)?.[1]?.content ?? "null";
  const entries = (JSON.parse(user) as { entries: { character: string; pairing: string }[] }).entries;
  return {
    themes: entries.map((e, i) => ({
      title: `主题${i + 1}`,
      story_zh: `第${i + 1}张卡`,
      subject_en: `a ${e.character} with a ${e.pairing}`,
    })),
  };
}
