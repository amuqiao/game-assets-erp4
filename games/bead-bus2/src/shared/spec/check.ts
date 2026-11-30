// 规格的完整校验（B2-0008 §3 M3）：形状由 Job 边界的 zod 合同保证，这里查语义，一次报全。不合法一律
// `BEAD_BUS2_SPEC_INVALID`（错误码由出关编排给）。
//   目标与容差只认 L2 胜率（R37）：写了只记录的读数报 `SPEC_METRIC_RECORD_ONLY`，别的键报 `SPEC_METRIC_UNKNOWN`（zod 合同
//   已挡住未知键，这里给不经合同的调用方兜同一条规则）。
//   L2 区间：0 ≤ lo ≤ hi ≤ 1、两位小数，且 hi − lo ≥ 2ε 或 lo = hi（目标点从 [lo + ε, hi − ε] 抽，B2-0008 §5）；容差
//   ∈ [0, 0.2]；`by_size` 按生效值（该尺寸的区间与容差）再查一次宽度。
//   车位余量下限 0–4 的整数；盲发上限 ≥ 0 的整数；Smax 1–64；颜色区间 1–25 的整数；机制区间为 ≥ 0 的整数且 lo ≤ hi；
//   `teach` 须恰一种机制且区间为 [1, 1]、其余 [0, 0]；`by_size` 的键是预设名；`layout` 已登记。
//   P1：机制数量非 0（任一机制上限 > 0）报「机制尚未实现」；`on_unreachable` 选 `reject` / `downgrade` 报「未实现」
//   （R19：首版只实现 `nearest`，选中另两种即明确报错，不静默回退）。
import { isLayoutKey, LAYOUT_KEYS } from "../layouts/registry.ts";
import { DOCKS, PALETTE_SIZE, SEAT_MAX } from "../limits.ts";
import { MECHANISM_KINDS } from "../rules/mechanisms.ts";
import { isSizeKey } from "../sizes.ts";
import { DEFAULT_TOLERANCE, TOLERANCE_MAX } from "./resolve.ts";
import { type Interval, METRICS, RECORD_ONLY_METRICS, type SpecInput, type SpecProblem } from "./types.ts";

/** 浮点比较的余量（两位小数的区间与容差相减）。 */
const EPS = 1e-9;

/** 是不是两位小数（0.01 的整数倍）。 */
export const isCents = (v: number): boolean => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6;

export function checkSpec(spec: SpecInput): SpecProblem[] {
  const problems: SpecProblem[] = [];
  const push = (path: string, code: string, message: string) => problems.push({ path, code, message });

  const integerInterval = (path: string, value: Interval, min: number, max: number): void => {
    const [lo, hi] = value;
    for (const [i, v] of [lo, hi].entries()) {
      if (!Number.isSafeInteger(v)) push(`${path}[${i}]`, "SPEC_NOT_INTEGER", `${path}[${i}] 应为整数，实际是 ${v}`);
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
          `${key} 只记录、不能作规格目标（R37：目标只有 L2 胜率），请删掉 ${path}.${key}`,
        );
      else push(`${path}.${key}`, "SPEC_METRIC_UNKNOWN", `${path}.${key} 不是规格指标（只有 ${METRICS.join("、")}）`);
    }
  };
  /** L2 区间的值域与两位小数；返回值域是否合法（宽度检查要用）。 */
  const rateInterval = (path: string, value: Interval): boolean => {
    let ok = true;
    for (const [i, v] of value.entries()) {
      if (!Number.isFinite(v) || v < 0 || v > 1) {
        push(`${path}[${i}]`, "SPEC_OUT_OF_RANGE", `${path}[${i}] 应在 0–1 之间，实际是 ${v}`);
        ok = false;
      } else if (!isCents(v)) {
        push(`${path}[${i}]`, "SPEC_NOT_CENTS", `${path}[${i}] 应为两位小数，实际是 ${v}`);
        ok = false;
      }
    }
    if (value[0] > value[1]) {
      push(path, "SPEC_INTERVAL_ORDER", `${path} 下限 ${value[0]} 大于上限 ${value[1]}`);
      ok = false;
    }
    return ok;
  };
  const toleranceOk = (path: string, v: number | undefined): boolean => {
    if (v === undefined) return true;
    if (Number.isFinite(v) && v >= 0 && v <= TOLERANCE_MAX) return true;
    push(path, "SPEC_OUT_OF_RANGE", `${path} 应在 0–${TOLERANCE_MAX} 之间，实际是 ${v}`);
    return false;
  };
  /** 区间宽度要容得下容差（B2-0008 §3）：hi − lo ≥ 2ε 或 lo = hi。 */
  const width = (path: string, value: Interval, epsilon: number): void => {
    const [lo, hi] = value;
    if (lo === hi || hi - lo >= 2 * epsilon - EPS) return;
    push(
      path,
      "SPEC_INTERVAL_NARROW",
      `${path} 宽 ${Math.round((hi - lo) * 100) / 100}，小于两倍容差 ${2 * epsilon}（目标点从 [lo + ε, hi − ε] 抽）；加宽区间、减小容差或写成 lo = hi`,
    );
  };
  const seatCap = (path: string, v: number | null | undefined): void => {
    if (v === null || v === undefined) return;
    if (!Number.isSafeInteger(v) || v < 1 || v > SEAT_MAX)
      push(path, "SPEC_OUT_OF_RANGE", `${path} 应为 1–${SEAT_MAX} 的整数，实际是 ${v}`);
  };
  const colors = (path: string, v: Interval | null | undefined): void => {
    if (v !== null && v !== undefined) integerInterval(path, v, 1, PALETTE_SIZE);
  };
  const slack = (path: string, v: number | null | undefined): void => {
    if (v === null || v === undefined) return;
    if (!Number.isSafeInteger(v) || v < 0 || v > DOCKS - 1)
      push(path, "SPEC_OUT_OF_RANGE", `${path} 应为 0–${DOCKS - 1} 的整数，实际是 ${v}`);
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
  slack("structure.dock_slack_min", structure.dock_slack_min);
  for (const kind of MECHANISM_KINDS)
    integerInterval(`structure.mechanisms.${kind}`, structure.mechanisms[kind], 0, Number.MAX_SAFE_INTEGER);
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

  metricKeys("targets", spec.targets);
  const target = spec.targets.l2_win_rate as Interval | undefined;
  let targetOk = false;
  if (target === undefined) push("targets.l2_win_rate", "SPEC_TARGET_MISSING", "规格须写 L2 胜率目标区间");
  else targetOk = rateInterval("targets.l2_win_rate", target);
  metricKeys("tolerance", spec.tolerance);
  const tolOk = toleranceOk("tolerance.l2_win_rate", spec.tolerance?.l2_win_rate);
  const epsilon = spec.tolerance?.l2_win_rate ?? DEFAULT_TOLERANCE;
  if (target !== undefined && targetOk && tolOk) width("targets.l2_win_rate", target, epsilon);

  for (const [size, override] of Object.entries(spec.by_size ?? {})) {
    const path = `by_size.${size}`;
    if (!isSizeKey(size)) {
      push(path, "SPEC_SIZE_UNKNOWN", `by_size 的键 ${size} 不是预设尺寸`);
      continue;
    }
    if (override === undefined) continue;
    seatCap(`${path}.structure.seat_cap`, override.structure?.seat_cap);
    colors(`${path}.structure.colors`, override.structure?.colors);
    slack(`${path}.structure.dock_slack_min`, override.structure?.dock_slack_min);
    metricKeys(`${path}.targets`, override.targets);
    metricKeys(`${path}.tolerance`, override.tolerance);
    const own = override.targets?.l2_win_rate;
    const ownOk = own === undefined || rateInterval(`${path}.targets.l2_win_rate`, own);
    const ownTolOk = toleranceOk(`${path}.tolerance.l2_win_rate`, override.tolerance?.l2_win_rate);
    // 该尺寸的生效区间与容差（未覆盖的取顶层），宽度要容得下容差。
    const effective = own ?? target;
    const effectiveEpsilon = override.tolerance?.l2_win_rate ?? epsilon;
    const changed = own !== undefined || override.tolerance?.l2_win_rate !== undefined;
    if (changed && effective !== undefined && ownOk && ownTolOk && (own !== undefined || targetOk))
      width(`${path}.targets.l2_win_rate`, effective, effectiveEpsilon);
  }
  return problems;
}
