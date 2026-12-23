// 规格的完整校验（B2-0008 §3 M3）：形状由 Job 边界的 zod 合同保证，这里查语义，一次报全。不合法一律
// `PIXEL_BUS_SPEC_INVALID`（错误码由出关编排给）。
//   难度模型已登记（`SPEC_MODEL_UNKNOWN`，骨架按名取难度尺子，取不到传 null 与已登记的名字）；顶层与 `by_size` 里的难度
//   区间都在该尺子里（`SPEC_TIER_UNKNOWN`）。难度区间本身的合法性是难度尺子的合同测试，不在每份规格上重查。
//   车位余量下限 0–4 的整数；盲发上限 ≥ 0 的整数；Smax 1–64；颜色区间 1–25 的整数；机制密度 0 ≤ lo ≤ hi ≤ 0.5、
//   权重为非负整数且至少一项 > 0（`SPEC_MECHANISMS`）；`teach` 是已登记的机制名；隧道数字区间为 ≥ 1 的整数；
//   `by_size` 的键是预设名，其 `mechanisms` 同样校验。

import { DOCKS, PALETTE_SIZE, SEAT_MAX } from "../core/limits.ts";
import { MECHANISM_KINDS } from "../core/rules/mechanisms.ts";
import type { DifficultyRuler } from "../difficulty/index.ts";
import { isSizeKey } from "../sizes.ts";
import type { Interval, MechanismsSpec, SpecInput, SpecProblem } from "./types.ts";

export function checkSpec(
  spec: SpecInput,
  ruler: DifficultyRuler | null,
  registered: readonly string[],
): SpecProblem[] {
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

  const mechanisms = (path: string, m: MechanismsSpec | undefined): void => {
    if (m === null || m === undefined) return;
    if ("teach" in m) {
      if (!MECHANISM_KINDS.includes(m.teach))
        push(
          `${path}.teach`,
          "SPEC_MECHANISMS",
          `${path}.teach 应为已登记的机制（${MECHANISM_KINDS.join("、")}），实际是 ${m.teach}`,
        );
      return;
    }
    const [lo, hi] = m.density;
    if (!(Number.isFinite(lo) && Number.isFinite(hi) && lo >= 0 && lo <= hi && hi <= 0.5))
      push(`${path}.density`, "SPEC_MECHANISMS", `${path}.density 应满足 0 ≤ 下限 ≤ 上限 ≤ 0.5，实际是 [${lo}, ${hi}]`);
    const weights = MECHANISM_KINDS.map((k) => m.weights?.[k] ?? 1);
    if (!weights.every((w) => Number.isSafeInteger(w) && w >= 0))
      push(`${path}.weights`, "SPEC_MECHANISMS", `${path}.weights 各项应为非负整数`);
    else if (weights.every((w) => w === 0))
      push(`${path}.weights`, "SPEC_MECHANISMS", `${path}.weights 至少一项应大于 0`);
  };

  const { difficulty } = spec;
  if (ruler !== null && ruler.key !== difficulty.model)
    throw new RangeError(`checkSpec got ruler ${ruler.key} for model ${difficulty.model}`);
  if (ruler === null)
    push(
      "difficulty.model",
      "SPEC_MODEL_UNKNOWN",
      `难度模型 ${difficulty.model} 未登记（已登记：${registered.join("、")}）`,
    );
  const tier = (path: string, value: string | undefined): void => {
    if (value === undefined || ruler === null || Object.hasOwn(ruler.meta.tiers, value)) return;
    push(
      path,
      "SPEC_TIER_UNKNOWN",
      `难度模型 ${ruler.key} 没有难度区间 ${value}（有：${Object.keys(ruler.meta.tiers).join("、")}）`,
    );
  };
  tier("difficulty.tier", difficulty.tier);

  const { structure } = spec;
  seatCap("structure.seat_cap", structure.seat_cap);
  colors("structure.colors", structure.colors);
  if (structure.steps != null) integerInterval("structure.steps", structure.steps, 1, Number.MAX_SAFE_INTEGER);
  if (structure.blind_max !== null && !(Number.isSafeInteger(structure.blind_max) && structure.blind_max >= 0))
    push(
      "structure.blind_max",
      "SPEC_OUT_OF_RANGE",
      `structure.blind_max 应为 ≥ 0 的整数，实际是 ${structure.blind_max}`,
    );
  slack("structure.dock_slack_min", structure.dock_slack_min);
  mechanisms("structure.mechanisms", structure.mechanisms);
  if (structure.tunnel_length !== null && structure.tunnel_length !== undefined)
    integerInterval("structure.tunnel_length", structure.tunnel_length, 1, Number.MAX_SAFE_INTEGER);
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
    mechanisms(`${path}.structure.mechanisms`, override.structure?.mechanisms);
    tier(`${path}.difficulty.tier`, override.difficulty?.tier);
  }
  return problems;
}
