// 规格的 Job 边界合同（B2-0008 §3）：zod 只管形状（字段、类型、未知字段、`by_size` 的键），语义校验（难度模型已登记、
// 档位在模型里、值域、机制区间……）在共用的 `checkSpec`，`parseSpec` 两步合起来一次报全。出关编排把问题一律报
// `BEAD_BUS2_SPEC_INVALID`。规格只写「要什么关」；排布、加难选择、不可达策略等「怎么做」在出关配置（B2-0010 §4）。
import { choice, z } from "@erp4/sdk";
import {
  checkSpec,
  DIFFICULTY_MODELS,
  SIZE_KEYS,
  SPEC_PRESETS,
  type SpecInput,
  type SpecProblem,
  specPreset,
} from "../shared/index.ts";

const Interval = z
  .array(z.number())
  .length(2)
  .pipe(z.tuple([z.number(), z.number()]));

const Tier = z.string().min(1).max(40);

const SizeOverride = z.strictObject({
  structure: z
    .strictObject({
      seat_cap: z.number().nullable().optional().meta({ title: "单车座位上限" }),
      colors: Interval.nullable().optional().meta({ title: "颜色数量区间" }),
      dock_slack_min: z.number().nullable().optional().meta({ title: "至少保留的车位余量" }),
    })
    .optional()
    .meta({ title: "结构约束" }),
  difficulty: z
    .strictObject({ tier: Tier.optional().meta({ title: "难度档位" }) })
    .optional()
    .meta({ title: "难度", description: "只能换档位，不能换难度模型" }),
});

/** 规格对象（内联 Job 参数）。 */
export const SpecParams = z.strictObject({
  key: z.string().min(1).max(40).meta({ title: "规格名" }),
  title: z.string().min(1).max(40).meta({ title: "规格标题" }),
  difficulty: z
    .strictObject({
      model: z.string().min(1).max(40).meta({ title: "难度模型" }),
      tier: Tier.meta({ title: "难度档位", description: "该难度模型登记过的档位名，区间取自模型" }),
    })
    .meta({ title: "难度" }),
  structure: z
    .strictObject({
      seat_cap: z.number().nullable().meta({ title: "单车座位上限", description: "留空取预设尺寸的默认值" }),
      colors: Interval.nullable().meta({
        title: "颜色数量区间",
        description: "依次填下限、上限；留空时保留画作原件颜色数",
      }),
      blind_max: z.number().nullable().meta({ title: "盲发上限", description: "硬约束（R41）；不填不约束" }),
      dock_slack_min: z
        .number()
        .nullable()
        .meta({ title: "至少保留的车位余量", description: "0–4，要求用不超过 5 减此值个车位可解；留空不约束" }),
      mechanisms: z
        .strictObject({
          freeze: Interval.meta({ title: "冰冻数量区间" }),
          pair: Interval.meta({ title: "双车数量区间" }),
          mystery: Interval.meta({ title: "神秘数量区间" }),
          tunnel: Interval.meta({ title: "隧道数量区间" }),
        })
        .meta({ title: "机制数量", description: "各机制在区间内按种子抽取个数；双车按对计" }),
      mechanism_use: choice({ normal: "常规", teach: "教学（恰一种机制、一个）" }).meta({ title: "机制用途" }),
      tunnel_length: Interval.nullable()
        .optional()
        .meta({ title: "隧道数字区间", description: "依次填下限、上限；留空取默认 3–5" }),
      mechanism_max: z.number().nullable().optional().meta({ title: "每关机制总数上限", description: "留空不限" }),
    })
    .meta({ title: "结构约束" }),
  by_size: z
    .strictObject(
      Object.fromEntries(
        SIZE_KEYS.map((k) => [k, SizeOverride.optional().meta({ title: k.slice(1).replace("x", "×") })]),
      ) as Record<(typeof SIZE_KEYS)[number], z.ZodOptional<typeof SizeOverride>>,
    )
    .optional()
    .meta({ title: "按尺寸覆盖", description: "仅覆盖需要例外的尺寸，其余尺寸沿用上述规格" }),
});

export type SpecParamsOutput = z.output<typeof SpecParams>;

export type SpecRead =
  | { readonly ok: true; readonly spec: SpecInput }
  | { readonly ok: false; readonly problems: SpecProblem[] };

/** 形状 + 语义，一次报全。 */
export function parseSpec(value: unknown): SpecRead {
  const shape = SpecParams.safeParse(value);
  if (!shape.success)
    return {
      ok: false,
      problems: shape.error.issues.map((issue) => ({
        path: issue.path.map(String).join("."),
        code: "SPEC_SHAPE",
        message: issue.message,
      })),
    };
  const spec: SpecInput = shape.data;
  const problems = checkSpec(spec);
  return problems.length > 0 ? { ok: false, problems } : { ok: true, spec };
}

/** 规格参数：预设名（B2-0008 §3 预设表）或内联规格对象（Q10-1）。 */
export const SpecPresetKey = choice(
  Object.fromEntries(SPEC_PRESETS.filter((s) => checkSpec(s).length === 0).map((s) => [s.key, s.title])),
);
const ProductionSpecParams = SpecParams.extend({
  difficulty: SpecParams.shape.difficulty
    .extend({
      model: choice(Object.fromEntries(DIFFICULTY_MODELS.entries.map((m) => [m.key, m.title]))).meta({
        title: "难度模型",
      }),
    })
    .meta({ title: "难度", description: "难度模型与它的档位；档位区间、容差都取自模型" }),
  structure: SpecParams.shape.structure
    .extend({
      seat_cap: SpecParams.shape.structure.shape.seat_cap.default(null),
      colors: SpecParams.shape.structure.shape.colors.default(null),
      blind_max: SpecParams.shape.structure.shape.blind_max.default(null),
      dock_slack_min: SpecParams.shape.structure.shape.dock_slack_min.default(null),
      mechanisms: z
        .strictObject({
          freeze: Interval.default([0, 0]).meta({ title: "冰冻数量区间" }),
          pair: Interval.default([0, 0]).meta({ title: "双车数量区间" }),
          mystery: Interval.default([0, 0]).meta({ title: "神秘数量区间" }),
          tunnel: Interval.default([0, 0]).meta({ title: "隧道数量区间" }),
        })
        .default({ freeze: [0, 0], pair: [0, 0], mystery: [0, 0], tunnel: [0, 0] })
        .meta({
          title: "机制数量",
          description: "各机制在区间内按种子抽取个数，双车按对计；默认四种区间均为 0、0（无机制）",
        }),
      mechanism_use: choice({ normal: "常规", teach: "教学（恰一种机制、一个）" })
        .default("normal")
        .meta({ title: "机制用途" }),
      tunnel_length: SpecParams.shape.structure.shape.tunnel_length.unwrap().default(null),
      mechanism_max: SpecParams.shape.structure.shape.mechanism_max.unwrap().default(null),
    })
    .prefault({})
    .meta({ title: "结构约束" }),
}).meta({ title: "自定义规格", description: "自行填写难度模型、档位与结构约束" });
export const SpecArg = z.xor([...SpecPresetKey.options, ProductionSpecParams]);

/** 规格参数 → 规格对象（预设名取预设表里的那一份）。 */
export const specOf = (arg: z.output<typeof SpecArg>): SpecInput => (typeof arg === "string" ? specPreset(arg) : arg);
