// 规格的完整校验（B2-0008 §3 M3）：形状由 Job 边界的 zod 合同保证，这里查语义，一次报全。不合法一律
// `BEAD_BUS2_SPEC_INVALID`（错误码由出关编排给）。
//   目标、容差、权重只认车位压力与关键步数（R37）：写了安全占比报 `SPEC_METRIC_RECORD_ONLY`（它只记录），别的键报
//   `SPEC_METRIC_UNKNOWN`（zod 合同已挡住未知键，这里给不经合同的调用方兜同一条规则）。
//   区间 lo ≤ hi；值域：车位压力 1–5 的整数、关键步数 ≥ 0 的整数；Smax 1–64；颜色区间 1–25 的整数；
//   盲发上限 ≥ 0 的整数；可见贪心胜率下限 0–1；机制区间为 ≥ 0 的整数且 lo ≤ hi；`teach` 须恰一种机制且区间为 [1, 1]、其余 [0, 0]；
//   `by_size` 的键是预设名；`layout` 已登记；`tolerance` ≥ 0；`weights` ≥ 0。
//   P1：机制数量非 0（任一机制上限 > 0）报「机制尚未实现」；`on_unreachable` 选 `reject` / `downgrade` 报「未实现」
//   （R19：首版只实现 `nearest`，选中另两种即明确报错，不静默回退）。

import { isLayoutKey, LAYOUT_KEYS } from "../layouts/registry.ts";
import { DOCKS, PALETTE_SIZE, SEAT_MAX } from "../limits.ts";
import { MECHANISM_KINDS } from "../rules/mechanisms.ts";
import { isSizeKey } from "../sizes.ts";
import {
  type Interval,
  METRICS,
  type Metric,
  type MetricMap,
  RECORD_ONLY_METRICS,
  type SpecInput,
  type SpecProblem,
} from "./types.ts";

/** 指标的值域与是否整数（B2-0008 §3）。 */
export const METRIC_DOMAIN: {
  readonly [M in Metric]: { readonly min: number; readonly max: number; readonly integer: boolean };
} = {
  dock_pressure: { min: 1, max: DOCKS, integer: true },
  critical: { min: 0, max: Number.MAX_SAFE_INTEGER, integer: true },
};

export function checkSpec(spec: SpecInput): SpecProblem[] {
  const problems: SpecProblem[] = [];
  const push = (path: string, code: string, message: string) => problems.push({ path, code, message });

  const interval = (path: string, value: Interval, min: number, max: number, integer: boolean): void => {
    const [lo, hi] = value;
    for (const [i, v] of [lo, hi].entries()) {
      if (!Number.isFinite(v)) push(`${path}[${i}]`, "SPEC_NOT_NUMBER", `${path}[${i}] 应为数`);
      else if (integer && !Number.isSafeInteger(v))
        push(`${path}[${i}]`, "SPEC_NOT_INTEGER", `${path}[${i}] 应为整数，实际是 ${v}`);
      else if (v < min || v > max)
        push(
          `${path}[${i}]`,
          "SPEC_OUT_OF_RANGE",
          `${path}[${i}] 应在 ${min}–${max === Number.MAX_SAFE_INTEGER ? "∞" : max} 之间，实际是 ${v}`,
        );
    }
    if (lo > hi) push(path, "SPEC_INTERVAL_ORDER", `${path} 下限 ${lo} 大于上限 ${hi}`);
  };
  const metricKeys = (path: string, value: object | undefined): void => {
    if (value === undefined) return;
    for (const key of Object.keys(value)) {
      if ((METRICS as readonly string[]).includes(key)) continue;
      if (RECORD_ONLY_METRICS.includes(key))
        push(
          `${path}.${key}`,
          "SPEC_METRIC_RECORD_ONLY",
          `${key} 只记录、不能作规格目标（R37：与关键步数是同一维度），请删掉 ${path}.${key}`,
        );
      else push(`${path}.${key}`, "SPEC_METRIC_UNKNOWN", `${path}.${key} 不是规格指标（只有 ${METRICS.join("、")}）`);
    }
  };
  const targets = (path: string, value: MetricMap<Interval>): void => {
    metricKeys(path, value);
    for (const m of METRICS) {
      const v = value[m];
      if (v !== undefined)
        interval(`${path}.${m}`, v, METRIC_DOMAIN[m].min, METRIC_DOMAIN[m].max, METRIC_DOMAIN[m].integer);
    }
  };
  const tolerance = (path: string, value: MetricMap<number> | undefined): void => {
    if (value === undefined) return;
    metricKeys(path, value);
    for (const m of METRICS) {
      const v = value[m];
      if (v !== undefined && !(Number.isFinite(v) && v >= 0))
        push(`${path}.${m}`, "SPEC_OUT_OF_RANGE", `${path}.${m} 应 ≥ 0，实际是 ${v}`);
    }
  };
  const seatCap = (path: string, v: number | null | undefined): void => {
    if (v === null || v === undefined) return;
    if (!Number.isSafeInteger(v) || v < 1 || v > SEAT_MAX)
      push(path, "SPEC_OUT_OF_RANGE", `${path} 应为 1–${SEAT_MAX} 的整数，实际是 ${v}`);
  };
  const colors = (path: string, v: Interval | null | undefined): void => {
    if (v !== null && v !== undefined) interval(path, v, 1, PALETTE_SIZE, true);
  };

  const { structure } = spec;
  seatCap("structure.seat_cap", structure.seat_cap);
  colors("structure.colors", structure.colors);
  if (structure.layout !== null && !isLayoutKey(structure.layout))
    push(
      "structure.layout",
      "SPEC_LAYOUT_UNKNOWN",
      `排布策略 ${structure.layout} 未登记（已登记：${LAYOUT_KEYS.join("、")}）`,
    );
  if (structure.blind_max !== null && !(Number.isSafeInteger(structure.blind_max) && structure.blind_max >= 0))
    push(
      "structure.blind_max",
      "SPEC_OUT_OF_RANGE",
      `structure.blind_max 应为 ≥ 0 的整数，实际是 ${structure.blind_max}`,
    );
  const pMin = structure.p_greedy_min;
  if (pMin !== null && !(Number.isFinite(pMin) && pMin >= 0 && pMin <= 1))
    push("structure.p_greedy_min", "SPEC_OUT_OF_RANGE", `structure.p_greedy_min 应在 0–1 之间，实际是 ${pMin}`);
  for (const kind of MECHANISM_KINDS)
    interval(`structure.mechanisms.${kind}`, structure.mechanisms[kind], 0, Number.MAX_SAFE_INTEGER, true);
  if (structure.mechanism_use === "teach") {
    const used = MECHANISM_KINDS.filter((k) => structure.mechanisms[k][1] > 0);
    const exact =
      used.length === 1 && used.every((k) => structure.mechanisms[k][0] === 1 && structure.mechanisms[k][1] === 1);
    const others = MECHANISM_KINDS.filter((k) => !used.includes(k)).every(
      (k) => structure.mechanisms[k][0] === 0 && structure.mechanisms[k][1] === 0,
    );
    if (!exact || !others)
      push("structure.mechanisms", "SPEC_TEACH_SHAPE", "教学用途须恰一种机制且区间为 [1, 1]，其余机制为 [0, 0]");
  }
  if (MECHANISM_KINDS.some((k) => structure.mechanisms[k][1] > 0))
    push("structure.mechanisms", "SPEC_MECHANISM_NOT_IMPLEMENTED", "机制尚未实现：P1 的规格机制数量只能为 [0, 0]");
  if (spec.on_unreachable !== "nearest")
    push(
      "on_unreachable",
      "SPEC_POLICY_NOT_IMPLEMENTED",
      `不可达策略 ${spec.on_unreachable} 尚未实现（首版只有 nearest）`,
    );
  targets("targets", spec.targets);
  tolerance("tolerance", spec.tolerance);
  metricKeys("weights", spec.weights);
  if (spec.weights !== undefined)
    for (const m of METRICS) {
      const v = spec.weights[m];
      if (v !== undefined && !(Number.isFinite(v) && v >= 0))
        push(`weights.${m}`, "SPEC_OUT_OF_RANGE", `weights.${m} 应 ≥ 0，实际是 ${v}`);
    }
  for (const [size, override] of Object.entries(spec.by_size ?? {})) {
    const path = `by_size.${size}`;
    if (!isSizeKey(size)) {
      push(path, "SPEC_SIZE_UNKNOWN", `by_size 的键 ${size} 不是预设尺寸`);
      continue;
    }
    if (override === undefined) continue;
    seatCap(`${path}.structure.seat_cap`, override.structure?.seat_cap);
    colors(`${path}.structure.colors`, override.structure?.colors);
    if (override.targets !== undefined) targets(`${path}.targets`, override.targets);
    tolerance(`${path}.tolerance`, override.tolerance);
  }
  return problems;
}
