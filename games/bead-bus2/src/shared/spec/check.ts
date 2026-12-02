// 规格的完整校验（B2-0008 §3 M3）：形状由 Job 边界的 zod 合同保证，这里查语义，一次报全。不合法一律
// `BEAD_BUS2_SPEC_INVALID`（错误码由出关编排给）。
//   难度模型已登记（`SPEC_MODEL_UNKNOWN`）；顶层与 `by_size` 里的档位都在该模型里（`SPEC_TIER_UNKNOWN`）。档位区间本身
//   的合法性是难度模型的合格测试，不在每份规格上重查。
//   车位余量下限 0–4 的整数；盲发上限 ≥ 0 的整数；Smax 1–64；颜色区间 1–25 的整数；机制区间为 ≥ 0 的整数且 lo ≤ hi；
//   `teach` 须恰一种机制且区间为 [1, 1]、其余 [0, 0]；隧道数字区间为 ≥ 1 的整数；机制总数上限为 ≥ 0 的整数且不小于
//   各机制下限之和；`by_size` 的键是预设名。
import { DIFFICULTY_MODELS } from "../difficulty/index.ts";
import { DOCKS, PALETTE_SIZE, SEAT_MAX } from "../limits.ts";
import { MECHANISM_KINDS } from "../rules/mechanisms.ts";
import { isSizeKey } from "../sizes.ts";
import type { Interval, SpecInput, SpecProblem } from "./types.ts";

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

  const { difficulty } = spec;
  const model = DIFFICULTY_MODELS.has(difficulty.model) ? DIFFICULTY_MODELS.get(difficulty.model) : null;
  if (model === null)
    push(
      "difficulty.model",
      "SPEC_MODEL_UNKNOWN",
      `难度模型 ${difficulty.model} 未登记（已登记：${DIFFICULTY_MODELS.keys.join("、")}）`,
    );
  const tier = (path: string, value: string | undefined): void => {
    if (value === undefined || model === null || Object.hasOwn(model.tiers, value)) return;
    push(
      path,
      "SPEC_TIER_UNKNOWN",
      `难度模型 ${model.key} 没有档位 ${value}（有：${Object.keys(model.tiers).join("、")}）`,
    );
  };
  tier("difficulty.tier", difficulty.tier);

  const { structure } = spec;
  seatCap("structure.seat_cap", structure.seat_cap);
  colors("structure.colors", structure.colors);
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
  if (structure.tunnel_length !== null && structure.tunnel_length !== undefined)
    integerInterval("structure.tunnel_length", structure.tunnel_length, 1, Number.MAX_SAFE_INTEGER);
  const max = structure.mechanism_max;
  if (max !== null && max !== undefined) {
    const floor = MECHANISM_KINDS.reduce((n, k) => n + structure.mechanisms[k][0], 0);
    if (!Number.isSafeInteger(max) || max < 0)
      push("structure.mechanism_max", "SPEC_OUT_OF_RANGE", `structure.mechanism_max 应为 ≥ 0 的整数，实际是 ${max}`);
    else if (max < floor)
      push(
        "structure.mechanism_max",
        "SPEC_MECHANISM_MAX",
        `structure.mechanism_max 为 ${max}，小于各机制下限之和 ${floor}`,
      );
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
    slack(`${path}.structure.dock_slack_min`, override.structure?.dock_slack_min);
    tier(`${path}.difficulty.tier`, override.difficulty?.tier);
  }
  return problems;
}
