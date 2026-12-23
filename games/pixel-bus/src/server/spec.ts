// 规格的 Job 边界合同（B2-0008 §3）：zod 只管形状（字段、类型、未知字段、`by_size` 的键），语义校验（难度模型已登记、
// 难度区间在模型里、值域、机制区间……）在共用的 `checkSpec`，`parseSpec` 两步合起来一次报全。出关编排把问题一律报
// `PIXEL_BUS_SPEC_INVALID`。规格只写「要什么关」；停止规则、局数等「怎么做」在出关配置（B2-0010 §4）。
import { choice, z } from "@erp4/sdk";
import {
  checkSpec,
  SIZE_KEYS,
  SPEC_PRESET_HINTS,
  SPEC_PRESETS,
  type SpecInput,
  type SpecProblem,
  specPreset,
} from "../shared/index.ts";
import { DIFFICULTY_RULERS } from "./registries.ts";

const Interval = z
  .array(z.number())
  .length(2)
  .pipe(z.tuple([z.number(), z.number()]));

const Tier = z.string().min(1).max(40);

const MECHANISM_TITLES = { freeze: "冰冻", pair: "双车", mystery: "神秘", tunnel: "隧道" } as const;

/** 机制要求（R51）：不填无机制；密度（机制车占本关车数的比例）加可选权重；或教学（只放一种、一个）。 */
const Mechanisms = z
  .xor([
    z
      .strictObject({
        density: Interval.meta({
          title: "机制密度区间",
          description: "依次填下限、上限，机制个数占本关车数的比例（双车一对算一个），0–0.5；按尺寸自动缩放",
        }),
        weights: z
          .strictObject({
            freeze: z.number().optional().meta({ title: "冰冻权重" }),
            pair: z.number().optional().meta({ title: "双车权重" }),
            mystery: z.number().optional().meta({ title: "神秘权重" }),
            tunnel: z.number().optional().meta({ title: "隧道权重" }),
          })
          .optional()
          .meta({ title: "机制权重", description: "非负整数，缺省各 1；写 0 即排除该机制，至少一项大于 0" }),
      })
      .meta({ title: "常规机制关" }),
    z
      .strictObject({
        teach: choice(MECHANISM_TITLES).meta({
          title: "教学机制",
        }),
      })
      .meta({ title: "教学关", description: "只放这一种机制、恰 1 个，并满足教学构成" }),
  ])
  .nullable();

const SizeOverride = z.strictObject({
  structure: z
    .strictObject({
      seat_cap: z.number().nullable().optional().meta({ title: "单车座位上限" }),
      colors: Interval.nullable().optional().meta({ title: "颜色数量区间" }),
      dock_slack_min: z.number().nullable().optional().meta({ title: "至少保留的车位余量" }),
      mechanisms: Mechanisms.optional().meta({
        title: "机制要求",
        description: "整体替换顶层机制要求；填空（null）表示本尺寸不放机制",
      }),
    })
    .optional()
    .meta({ title: "结构约束" }),
  difficulty: z
    .strictObject({ tier: Tier.optional().meta({ title: "难度区间" }) })
    .optional()
    .meta({ title: "难度", description: "只能换难度区间，不能换难度模型" }),
});

/** 规格对象（内联 Job 参数）。 */
export const SpecParams = z.strictObject({
  key: z.string().min(1).max(40).meta({ title: "规格名" }),
  title: z.string().min(1).max(40).meta({ title: "规格标题" }),
  difficulty: z
    .strictObject({
      model: z.string().min(1).max(40).meta({ title: "难度模型" }),
      tier: Tier.meta({ title: "难度区间", description: "该难度模型登记过的难度区间名，区间取自模型" }),
    })
    .meta({ title: "难度" }),
  structure: z
    .strictObject({
      steps: Interval.nullable()
        .optional()
        .meta({ title: "派车步数区间", description: "实际车辆数减双车对数的硬区间，留空不限制" }),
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
      mechanisms: Mechanisms.meta({
        title: "机制要求",
        description: "留空无机制；填密度区间（可加权重）出常规机制关；或选教学机制出教学关",
      }),
      tunnel_length: Interval.nullable()
        .optional()
        .meta({ title: "隧道数字区间", description: "依次填下限、上限；留空取默认 3–5" }),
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
  const problems = checkSpec(spec, rulerOf(spec.difficulty.model), DIFFICULTY_RULERS.keys);
  return problems.length > 0 ? { ok: false, problems } : { ok: true, spec };
}

/** 骨架按名取难度尺子；没登记为 null（由 `checkSpec` 报 `SPEC_MODEL_UNKNOWN`）。 */
const rulerOf = (key: string) => (DIFFICULTY_RULERS.has(key) ? DIFFICULTY_RULERS.get(key) : null);

/** 规格参数：预设名（B2-0008 §3 预设表）或内联规格对象（Q10-1）。 */
export const SpecPresetKey = choice(
  Object.fromEntries(
    SPEC_PRESETS.filter((s) => checkSpec(s, rulerOf(s.difficulty.model), DIFFICULTY_RULERS.keys).length === 0).map(
      (s) => {
        const hint = SPEC_PRESET_HINTS[s.key];
        return [s.key, hint === undefined ? s.title : `${s.title}（${hint}）`];
      },
    ),
  ),
);
const ProductionSpecParams = SpecParams.extend({
  difficulty: SpecParams.shape.difficulty
    .extend({
      model: DIFFICULTY_RULERS.choice().meta({ title: "难度模型" }),
    })
    .meta({ title: "难度", description: "难度模型与它的难度区间；区间端点、容差都取自模型" }),
  structure: SpecParams.shape.structure
    .extend({
      steps: SpecParams.shape.structure.shape.steps.unwrap().default(null),
      seat_cap: SpecParams.shape.structure.shape.seat_cap.default(null),
      colors: SpecParams.shape.structure.shape.colors.default(null),
      blind_max: SpecParams.shape.structure.shape.blind_max.default(null),
      dock_slack_min: SpecParams.shape.structure.shape.dock_slack_min.default(null),
      mechanisms: SpecParams.shape.structure.shape.mechanisms.default(null),
      tunnel_length: SpecParams.shape.structure.shape.tunnel_length.unwrap().default(null),
    })
    .prefault({})
    .meta({ title: "结构约束" }),
}).meta({ title: "自定义规格", description: "自行填写难度模型、难度区间与结构约束" });
export const SpecArg = z.xor([...SpecPresetKey.options, ProductionSpecParams]);

/** 规格参数 → 规格对象（预设名取预设表里的那一份）。 */
export const specOf = (arg: z.output<typeof SpecArg>): SpecInput => (typeof arg === "string" ? specPreset(arg) : arg);
