// 册位只声明选关硬条件，名称不推导条件。候选、手选、分配与发布由平台使用同一个条件编译器。
import { type Condition, choice, defineSlotSpec, z } from "@erp4/sdk";
import { MECHANISM_KINDS, PALETTE_SIZE, SIZE_PRESETS } from "../../shared/index.ts";
import { DIFFICULTY_RULERS } from "../registries.ts";

const cellsMax = Math.max(...SIZE_PRESETS.map((p) => p.width * p.height));
function interval(value: z.ZodNumber, title: string) {
  return z
    .strictObject({
      min: value.exactOptional().meta({ title: "下限" }),
      max: value.exactOptional().meta({ title: "上限" }),
    })
    .refine(
      ({ min, max }) =>
        (min !== undefined || max !== undefined) && (min === undefined || max === undefined || min <= max),
      "至少填写一端，且下限不能大于上限",
    )
    .meta({ title, "x-layout": "range" });
}
const count = (title: string, lower = 0, upper = cellsMax) => interval(z.number().int().min(lower).max(upper), title);

export const LevelSlotSpec = z.strictObject({
  sizes: z
    .array(choice(Object.fromEntries(SIZE_PRESETS.map((p) => [p.key, `${p.width}×${p.height}`]))))
    .min(1)
    .refine((a) => new Set(a).size === a.length, "尺寸不能重复")
    .optional()
    .meta({ title: "允许尺寸" }),
  steps: count("派车步数", 1).optional(),
  colors: count("最终色数", 1, PALETTE_SIZE).optional(),
  mechanisms: z
    .strictObject(
      Object.fromEntries(
        MECHANISM_KINDS.map((kind) => [
          kind,
          count(({ freeze: "冰冻", pair: "双车", mystery: "神秘", tunnel: "隧道" } as const)[kind]).optional(),
        ]),
      ),
    )
    .optional()
    .meta({ title: "机制数量" }),
  difficulty: z
    .strictObject({
      model: choice(Object.fromEntries(DIFFICULTY_RULERS.entries.map((m) => [m.key, m.title]))).meta({ title: "模型" }),
      version: z.int().min(1).meta({ title: "模型版本" }),
      win_rate: interval(z.number().min(0).max(1), "模拟胜率（0–1）").optional(),
    })
    .optional()
    .meta({ title: "难度读数" }),
  teach_structure: z.boolean().optional().meta({ "x-widget": "optional-boolean", title: "教学构成满足" }),
  spec_hit: z.boolean().optional().meta({ "x-widget": "optional-boolean", title: "命中原生产要求" }),
  readings_exact: z.boolean().optional().meta({ "x-widget": "optional-boolean", title: "诊断全部算完" }),
});

export const LEVEL_SLOT_SPEC = defineSlotSpec({
  schema: LevelSlotSpec,
  conditions(spec) {
    // 只有正式制作的关能进册（R90）；没有规格的册位由分配器与导出器把关。
    const conditions: Condition[] = [{ attribute: "usage", op: "EQ", value: "production" }];
    if (spec.sizes !== undefined) conditions.push({ attribute: "size", op: "IN", value: spec.sizes });
    for (const key of ["steps", "colors"] as const)
      if (spec[key] !== undefined) conditions.push({ attribute: key, op: "RANGE", value: spec[key] });
    for (const kind of MECHANISM_KINDS) {
      const range = spec.mechanisms?.[kind];
      if (range !== undefined)
        conditions.push({ attribute: `mech_${kind}`, op: "RANGE", value: range as { min?: number; max?: number } });
    }
    if (spec.difficulty !== undefined) {
      conditions.push({ attribute: "win_wins", op: "EXISTS" });
      conditions.push({ attribute: "difficulty_model", op: "EQ", value: spec.difficulty.model });
      conditions.push({ attribute: "difficulty_model_version", op: "EQ", value: spec.difficulty.version });
      if (spec.difficulty.win_rate !== undefined)
        conditions.push({ attribute: "win_rate", op: "RANGE", value: spec.difficulty.win_rate });
    }
    for (const key of ["teach_structure", "spec_hit", "readings_exact"] as const)
      if (spec[key] !== undefined) conditions.push({ attribute: key, op: "EQ", value: spec[key] });
    return conditions;
  },
});
