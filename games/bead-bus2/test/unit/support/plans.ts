// 测试辅助：按策略输入造一份合格的扩写计划（每层取下限个物体、按层轮流分配前 P 种调色板色、不用点缀色），以及
// `texts.generate` 子 Job 的成功结果。
import { layersOf, OBJECT_COUNTS, type PromptInput, type ScenePlan } from "../../../src/server/index.ts";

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
          })),
        ];
      }),
    ),
    color_plan: colorPlan,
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

/** 层叠计划（RS-15 层叠点缀类策略）：合格计划的每个物体加一句画法，顶层加两条点缀。 */
export function layeredPlan(input: PromptInput): ScenePlan {
  const plan = validPlan(input);
  return {
    ...plan,
    layers: Object.fromEntries(
      Object.entries(plan.layers).map(([layer, objects]) => [
        layer,
        (objects ?? []).map((o, i) => ({ ...o, look: `${layer} pattern ${i + 1} in clumps of two blues` })),
      ]),
    ),
    accents: ["lit windows in the tower", "two red buoys"],
  };
}

/** `texts.generate` 文字输出（构思）成功时的子 Job 结果。 */
export const textsTextResult = (text: string) => ({
  text,
  output: null,
  model: "fake-schema",
  finish: "COMPLETED",
  usage: { input_tokens: 400, cached_input_tokens: 0, output_tokens: 200, reasoning_tokens: 50 },
});
