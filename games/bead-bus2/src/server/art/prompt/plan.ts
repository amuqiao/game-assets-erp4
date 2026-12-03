// 扩写的场景计划（B2-0005 §3.4.1、§3.4.3）：每层物体数表与计划的 zod schema。同一份 zod 定义两处用——`z.toJSONSchema`
// 生成 `texts.generate` 的 `output.schema`（OpenAI strict：全部字段 required、`additionalProperties: false`，不用
// `maxLength` / `uniqueItems`），游戏侧再用它解析扩写结果；strict 管不到的规则在 `validate.ts`（V1–V6）。
import { z } from "@erp4/sdk";
import type { SizeKey } from "../../../shared/sizes.ts";
import type { PromptInput } from "./types.ts";

export const LAYERS = ["background", "midground", "foreground"] as const;
export type Layer = (typeof LAYERS)[number];

export const ROLES = ["main", "shade", "outline", "highlight", "accent"] as const;
export const POSITIONS = [
  "top",
  "upper",
  "middle",
  "lower",
  "bottom",
  "left",
  "right",
  "center",
  "full width",
] as const;
/** 没有 `small`：小物件不进计划。 */
export const OBJECT_SIZES = ["huge", "large", "medium"] as const;

type Range = readonly [number, number];

/** 每层物体数（暂定，B2-0005 §3.4.1）：铺满按「物体少而大」，随尺寸略增；17×18 只有一个前景主体。 */
export const OBJECT_COUNTS: Readonly<Record<SizeKey, Partial<Record<Layer, Range>>>> = {
  s17x18: { foreground: [1, 1] },
  s24x28: { background: [2, 3], midground: [1, 2], foreground: [1, 2] },
  s30x32: { background: [2, 3], midground: [1, 3], foreground: [1, 2] },
  s38x42: { background: [2, 4], midground: [2, 3], foreground: [1, 3] },
  s38x52: { background: [3, 4], midground: [2, 3], foreground: [1, 3] },
};

/** 单主体的部件数（写进主体的 `colors` 与 `name`）。 */
const SUBJECT_PARTS: Range = [2, 4];
/** 每个物体的颜色数（铺满）与 `overlaps` 的条数上限。 */
const OBJECT_COLORS: Range = [1, 4];
const OVERLAPS_MAX = 4;

/** 本预设计划里出现的层（按从后到前）。 */
export const layersOf = (input: PromptInput): Layer[] =>
  LAYERS.filter((layer) => OBJECT_COUNTS[input.size.key][layer] !== undefined);

/**
 * 计划的变体：`flat` 是 `llm_expand` 的原形；`layered` 给每个物体加自由文字的画法 `look`，顶层加点缀 `accents`
 * （RS-15，层叠点缀类策略）。
 */
export type PlanShape = "flat" | "layered";
/** `accents` 的条数。 */
export const ACCENTS_COUNT: Range = [0, 4];

/** 本预设的计划 schema。 */
export function planSchema(input: PromptInput, variant: PlanShape = "flat") {
  const color = z.enum(input.palette.map((c) => c.name) as [string, ...string[]]);
  const subject = input.composition === "SUBJECT";
  const [colorsMin, colorsMax] = subject ? SUBJECT_PARTS : OBJECT_COLORS;
  const base = {
    name: z.string(),
    position: z.enum(POSITIONS),
    size: z.enum(OBJECT_SIZES),
    colors: z.array(color).min(colorsMin).max(colorsMax),
    overlaps: z.array(z.string()).min(0).max(OVERLAPS_MAX),
  };
  const object = z.strictObject(variant === "layered" ? { ...base, look: z.string() } : base);
  const layers = layersOf(input);
  const shape = Object.fromEntries(
    layers.map((layer) => {
      const [min, max] = OBJECT_COUNTS[input.size.key][layer] as Range;
      return [layer, z.array(object).min(min).max(max)];
    }),
  );
  return z.strictObject({
    layers: z.strictObject(shape),
    color_plan: z
      .array(
        z.strictObject({
          color,
          layer: z.enum(layers as [Layer, ...Layer[]]),
          role: z.enum(ROLES),
        }),
      )
      .min(input.colors)
      .max(input.colors),
    scene_prompt: z.string(),
    ...(variant === "layered" ? { accents: z.array(z.string()).min(ACCENTS_COUNT[0]).max(ACCENTS_COUNT[1]) } : {}),
  });
}

export interface PlanObject {
  readonly name: string;
  readonly position: string;
  readonly size: string;
  readonly colors: readonly string[];
  readonly overlaps: readonly string[];
  /** 画法（只在 `layered` 计划里）。 */
  readonly look?: string;
}

/** 解析后的计划。 */
export interface ScenePlan {
  readonly layers: Partial<Record<Layer, readonly PlanObject[]>>;
  readonly color_plan: readonly { readonly color: string; readonly layer: Layer; readonly role: string }[];
  readonly scene_prompt: string;
  /** 点缀（只在 `layered` 计划里）。 */
  readonly accents?: readonly string[];
}

/** The plan's colors deduplicated by first appearance, each with the entry that first names it. */
export function plannedColors(plan: ScenePlan): ScenePlan["color_plan"] {
  const seen = new Set<string>();
  return plan.color_plan.filter((c) => {
    if (seen.has(c.color)) return false;
    seen.add(c.color);
    return true;
  });
}

/** `texts.generate` 的 `output.schema`：zod 生成的 JSON Schema，去掉 `$schema`（只要 schema 本身）。 */
export function planJsonSchema(input: PromptInput, variant: PlanShape = "flat"): Record<string, unknown> {
  const { $schema: _dialect, ...schema } = z.toJSONSchema(planSchema(input, variant)) as Record<string, unknown>;
  return schema;
}
