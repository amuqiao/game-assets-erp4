// 规格的 Job 边界合同（B2-0008 §3）：zod 只管形状（字段、类型、未知字段、`by_size` 的键），语义校验（区间、值域、
// 两位小数、区间宽度与容差、已登记的排布、P1 不支持机制……）在共用的 `checkSpec`，`parseSpec` 两步合起来一次报全。出关编排把问题一律报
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
  nearest: "nearest：跑满候选，产出离目标点最近的关并标未命中",
  reject: "reject：拒绝生产（尚未实现）",
  downgrade: "downgrade：降到画作达得到的规格（尚未实现）",
});

// 目标与容差只有 L2 胜率（R37）：写了只记录的读数是未知键，`parseSpec` 把它报成「只记录」。
const Interval = z.tuple([z.number(), z.number()]);
const Targets = z.strictObject({ l2_win_rate: Interval.meta({ title: "L2 胜率区间", description: "0–1，两位小数" }) });
const SizeTargets = z.strictObject({ l2_win_rate: Interval.optional() });
const Tolerance = z.strictObject({ l2_win_rate: z.number().optional() });

const SizeOverride = z.strictObject({
  structure: z
    .strictObject({
      seat_cap: z.number().nullable().optional(),
      colors: Interval.nullable().optional(),
      dock_slack_min: z.number().nullable().optional(),
    })
    .optional(),
  targets: SizeTargets.optional(),
  tolerance: Tolerance.optional(),
});

/** 规格对象（内联 Job 参数）。 */
export const SpecParams = z.strictObject({
  key: z.string().min(1).max(40).meta({ title: "规格名" }),
  title: z.string().min(1).max(40).meta({ title: "规格标题" }),
  structure: z.strictObject({
    seat_cap: z.number().nullable().meta({ title: "单车上限 Smax", description: "不填取预设尺寸的默认值" }),
    colors: Interval.nullable().meta({ title: "颜色区间", description: "不填时 N = 画作原件颜色数、不合并" }),
    layout: z.string().nullable().meta({ title: "排布策略", description: "不填为 peel_round_robin" }),
    blind_max: z.number().nullable().meta({ title: "盲发上限", description: "硬约束（R41）；不填不约束" }),
    dock_slack_min: z
      .number()
      .nullable()
      .meta({ title: "车位余量下限", description: "硬约束（R40）：车位压力 ≤ 5 − 余量，0–4；不填不约束" }),
    mechanisms: z.strictObject({ freeze: Interval, pair: Interval, mystery: Interval, tunnel: Interval }),
    mechanism_use: choice({ normal: "常规", teach: "教学（恰一种机制、一个）" }),
  }),
  on_unreachable: UnreachablePolicy,
  targets: Targets,
  tolerance: Tolerance.optional().meta({ title: "容差", description: "L2 胜率的容差 ε，0–0.2，不填 0.05" }),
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
        // 目标或容差里写了只记录的读数（R37）单独成条，别的未知键照常报形状问题。
        const metricMap = ["targets", "tolerance"].includes(String(issue.path.at(-1)));
        const recordOnly = metricMap ? issue.keys.filter((key) => RECORD_ONLY_METRICS.includes(key)) : [];
        const rest = issue.keys.filter((key) => !recordOnly.includes(key));
        const at = (key: string) => (path === "" ? key : `${path}.${key}`);
        return [
          ...recordOnly.map((key) => ({
            path: at(key),
            code: "SPEC_METRIC_RECORD_ONLY",
            message: `${key} 只记录、不能作规格目标（R37：目标只有 L2 胜率），请删掉 ${at(key)}`,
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
