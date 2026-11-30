// 规格的 Job 边界合同（B2-0008 §3）：zod 只管形状（字段、类型、未知字段、`by_size` 的键），语义校验（区间、值域、
// 已登记的排布、P1 不支持机制……）在共用的 `checkSpec`，`parseSpec` 两步合起来一次报全。出关编排把问题一律报
// `BEAD_BUS2_SPEC_INVALID`。
import { choice, z } from "@erp4/sdk";
import {
  checkSpec,
  RECORD_ONLY_METRICS,
  SIZE_KEYS,
  SPEC_PRESETS,
  type SpecInput,
  type SpecProblem,
  specPreset,
} from "../shared/index.ts";

/** 不可达策略（R19），选项带中文说明；首版只实现 `nearest`，另两种选中即 `BEAD_BUS2_SPEC_INVALID`。 */
export const UnreachablePolicy = choice({
  nearest: "nearest：跑满候选，产出离规格最近的关并标未命中",
  reject: "reject：拒绝生产（尚未实现）",
  downgrade: "downgrade：降到画作达得到的车位压力（尚未实现）",
});

// 目标、容差、权重只有车位压力与关键步数（R37）：写了安全占比是未知键，`parseSpec` 把它报成「只记录」。
const Interval = z.tuple([z.number(), z.number()]);
const MetricIntervals = z.strictObject({
  dock_pressure: Interval.optional(),
  critical: Interval.optional(),
});
const MetricNumbers = z.strictObject({
  dock_pressure: z.number().optional(),
  critical: z.number().optional(),
});

const SizeOverride = z.strictObject({
  structure: z
    .strictObject({ seat_cap: z.number().nullable().optional(), colors: Interval.nullable().optional() })
    .optional(),
  targets: MetricIntervals.optional(),
  tolerance: MetricNumbers.optional(),
});

/** 规格对象（内联 Job 参数）。 */
export const SpecParams = z.strictObject({
  key: z.string().min(1).max(40).meta({ title: "规格名" }),
  title: z.string().min(1).max(40).meta({ title: "规格标题" }),
  structure: z.strictObject({
    seat_cap: z.number().nullable().meta({ title: "单车上限 Smax", description: "不填取预设尺寸的默认值" }),
    colors: Interval.nullable().meta({ title: "颜色区间", description: "不填在 [尺寸下限, 画作颜色数] 内取 N" }),
    layout: z.string().nullable().meta({ title: "排布策略", description: "不填为 peel_round_robin" }),
    blind_max: z.number().nullable().meta({ title: "盲发上限", description: "硬约束（R41）；不填不约束" }),
    p_greedy_min: z
      .number()
      .nullable()
      .meta({ title: "可见贪心胜率下限", description: "硬约束（R41）：低于它的加难步撤回；不填不约束" }),
    mechanisms: z.strictObject({ freeze: Interval, pair: Interval, mystery: Interval, tunnel: Interval }),
    mechanism_use: choice({ normal: "常规", teach: "教学（恰一种机制、一个）" }),
  }),
  on_unreachable: UnreachablePolicy,
  targets: MetricIntervals,
  tolerance: MetricNumbers.optional(),
  weights: MetricNumbers.optional(),
  by_size: z
    .strictObject(
      Object.fromEntries(SIZE_KEYS.map((k) => [k, SizeOverride.optional()])) as Record<
        (typeof SIZE_KEYS)[number],
        z.ZodOptional<typeof SizeOverride>
      >,
    )
    .optional(),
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
      problems: shape.error.issues.flatMap((issue): SpecProblem[] => {
        const path = issue.path.map(String).join(".");
        if (issue.code !== "unrecognized_keys") return [{ path, code: "SPEC_SHAPE", message: issue.message }];
        // 只记录的读数（R37）单独成条，别的未知键照常报形状问题。
        const recordOnly = issue.keys.filter((key) => RECORD_ONLY_METRICS.includes(key));
        const rest = issue.keys.filter((key) => !RECORD_ONLY_METRICS.includes(key));
        const at = (key: string) => (path === "" ? key : `${path}.${key}`);
        return [
          ...recordOnly.map((key) => ({
            path: at(key),
            code: "SPEC_METRIC_RECORD_ONLY",
            message: `${key} 只记录、不能作规格目标（R37：与关键步数是同一维度），请删掉 ${at(key)}`,
          })),
          ...(rest.length === 0 ? [] : [{ path, code: "SPEC_SHAPE", message: issue.message }]),
        ];
      }),
    };
  const spec: SpecInput = shape.data;
  const problems = checkSpec(spec);
  return problems.length > 0 ? { ok: false, problems } : { ok: true, spec };
}

/** 规格参数：预设名（B2-0008 §3 预设表）或内联规格对象（Q10-1）。 */
export const SpecPresetKey = choice(Object.fromEntries(SPEC_PRESETS.map((s) => [s.key, `${s.key}：${s.title}`])));
export const SpecArg = z.union([SpecPresetKey, SpecParams]);

/** 规格参数 → 规格对象（预设名取预设表里的那一份）。 */
export const specOf = (arg: z.output<typeof SpecArg>): SpecInput => (typeof arg === "string" ? specPreset(arg) : arg);
