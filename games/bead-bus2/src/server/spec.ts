// 规格的 Job 边界合同（B2-0008 §3）：zod 只管形状（字段、类型、未知字段、`by_size` 的键），语义校验（区间、值域、
// 两位小数、区间宽度与容差、已登记的排布、P1 不支持机制……）在共用的 `checkSpec`，`parseSpec` 两步合起来一次报全。出关编排把问题一律报
// `BEAD_BUS2_SPEC_INVALID`。
import { choice, z } from "@erp4/sdk";
import {
  checkSpec,
  LAYOUTS,
  RECORD_ONLY_METRICS,
  SIZE_KEYS,
  SPEC_PRESETS,
  type SpecInput,
  type SpecProblem,
  specPreset,
} from "../shared/index.ts";

/** 研究规格保留未实现策略的明确诊断，生产参数只提供已实现策略。 */
const ResearchUnreachablePolicy = choice({
  nearest: "产出最近候选，并记录是否命中",
  reject: "reject：拒绝生产（尚未实现）",
  downgrade: "downgrade：降到画作达得到的规格（尚未实现）",
});
export const UnreachablePolicy = choice({ nearest: "产出最近候选，并记录是否命中" });

// 目标与容差只有 L2 胜率（R37）：写了只记录的读数是未知键，`parseSpec` 把它报成「只记录」。
const Interval = z
  .array(z.number())
  .length(2)
  .pipe(z.tuple([z.number(), z.number()]));
const Targets = z.strictObject({
  l2_win_rate: Interval.meta({
    title: "L2 胜率区间",
    description: "按下限、上限顺序填写两个 0–1 的数，保留两位小数，例如 0.50、0.75",
  }),
});
const SizeTargets = z.strictObject({ l2_win_rate: Targets.shape.l2_win_rate.optional() });
const Tolerance = z.strictObject({
  l2_win_rate: z.number().optional().meta({ title: "L2 胜率容差", description: "0–0.2，不填为 0.05" }),
});

const SizeOverride = z.strictObject({
  structure: z
    .strictObject({
      seat_cap: z.number().nullable().optional().meta({ title: "单车座位上限" }),
      colors: Interval.nullable().optional().meta({ title: "颜色数量区间" }),
      dock_slack_min: z.number().nullable().optional().meta({ title: "至少保留的车位余量" }),
    })
    .optional()
    .meta({ title: "结构约束" }),
  targets: SizeTargets.optional().meta({ title: "模拟玩家目标胜率" }),
  tolerance: Tolerance.optional().meta({ title: "容差" }),
});

/** 规格对象（内联 Job 参数）。 */
export const SpecParams = z.strictObject({
  key: z.string().min(1).max(40).meta({ title: "规格名" }),
  title: z.string().min(1).max(40).meta({ title: "规格标题" }),
  structure: z
    .strictObject({
      seat_cap: z.number().nullable().meta({ title: "单车座位上限", description: "留空取预设尺寸的默认值" }),
      colors: Interval.nullable().meta({
        title: "颜色数量区间",
        description: "依次填下限、上限；留空时保留画作原件颜色数",
      }),
      layout: z.string().nullable().meta({ title: "排布策略", description: "不填为 peel_round_robin" }),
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
        .meta({ title: "机制数量", description: "当前仅支持无机制，四种区间均填 0、0" }),
      mechanism_use: choice({ normal: "常规", teach: "教学（恰一种机制、一个）" }).meta({ title: "机制用途" }),
    })
    .meta({ title: "结构约束" }),
  on_unreachable: ResearchUnreachablePolicy.meta({ title: "未命中时的处理" }),
  targets: Targets.meta({ title: "模拟玩家目标胜率" }),
  tolerance: Tolerance.optional().meta({ title: "容差", description: "L2 胜率的容差 ε，0–0.2，不填 0.05" }),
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
export const SpecPresetKey = choice(
  Object.fromEntries(SPEC_PRESETS.filter((s) => checkSpec(s).length === 0).map((s) => [s.key, s.title])),
);
const ProductionSpecParams = SpecParams.extend({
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
          description: "当前仅支持无机制，默认四种区间均为 0、0",
        }),
      mechanism_use: choice({ normal: "常规" }).default("normal").meta({ title: "机制用途" }),
      layout: choice(Object.fromEntries(Object.values(LAYOUTS).map((layout) => [layout.key, layout.title])))
        .nullable()
        .default(null)
        .meta({
          title: "基础排布策略",
          description: "留空按剥层轮流分列，构造可解起点后再搜索目标难度",
        }),
    })
    .prefault({})
    .meta({ title: "结构约束" }),
  on_unreachable: UnreachablePolicy.default("nearest").meta({ title: "未命中时的处理" }),
}).meta({ title: "自定义规格", description: "自行填写结构约束与正式 L2 胜率区间" });
export const SpecArg = z.xor([...SpecPresetKey.options, ProductionSpecParams]);

/** 规格参数 → 规格对象（预设名取预设表里的那一份）。 */
export const specOf = (arg: z.output<typeof SpecArg>): SpecInput => (typeof arg === "string" ? specPreset(arg) : arg);
