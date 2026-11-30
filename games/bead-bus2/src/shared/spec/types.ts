// 规格（B2-0008 §3，R19、R30、R32、R33、R37、R41）：目标区间 + 结构约束，是生产的输入，不是档位。这里是形状的 TS 类型
// （与服务端 zod 合同同形，snake_case 与 Job 参数一致）与解析后的形态；校验在 `check.ts`，解析在 `resolve.ts`。
// 难度 = 模拟玩家通关率（R38）：规格的出关目标只有 L2 胜率 `l2_win_rate`（区间，所有尺寸共用，17×18 用 `by_size`）。
import type { MechanismKind } from "../rules/mechanisms.ts";
import type { SizeKey } from "../sizes.ts";

/** 闭区间 [lo, hi]。 */
export type Interval = readonly [number, number];

/** 规格目标只有 L2 胜率（R37）。 */
export type Metric = "l2_win_rate";
export const METRICS: readonly Metric[] = ["l2_win_rate"];

/**
 * 只记录、不能作规格目标的读数（B2-0008 §1.2–§1.3）：写进规格的 `targets` 或 `tolerance` 报 `SPEC_METRIC_RECORD_ONLY`；
 * 别的未知键报形状或 `SPEC_METRIC_UNKNOWN`。
 */
export const RECORD_ONLY_METRICS: readonly string[] = [
  "l1_win_rate",
  "l3_win_rate",
  "info_gap",
  "l2_step_error",
  "fatal_share",
  "trap_depth",
  "trap_depth_max",
  "dock_pressure",
  "critical",
  "decisions",
  "blind_steps",
  "p_greedy",
  "p_rand",
];

export type UnreachablePolicy = "nearest" | "reject" | "downgrade";
export const UNREACHABLE_POLICIES: readonly UnreachablePolicy[] = ["nearest", "reject", "downgrade"];

export type MechanismUse = "normal" | "teach";

export interface SpecStructure {
  /** 单车上限 Smax；null 取预设尺寸的默认值。 */
  readonly seat_cap: number | null;
  /** 颜色区间；null 时 N = 画作原件颜色数、不合并（R44）。 */
  readonly colors: Interval | null;
  /** 排布策略名；null 取 `peel_round_robin`。 */
  readonly layout: string | null;
  /** 盲发上限（硬约束，R41）；null 不约束。 */
  readonly blind_max: number | null;
  /** 车位余量下限（硬约束，R40、R41）：车位压力 ≤ 5 − 余量；0–4 的整数，null 不约束。 */
  readonly dock_slack_min: number | null;
  /** 各机制数量区间（双车按对计）。 */
  readonly mechanisms: { readonly [K in MechanismKind]: Interval };
  readonly mechanism_use: MechanismUse;
}

/** 目标区间：只有 L2 胜率（0–1，两位小数）。 */
export interface SpecTargets {
  readonly l2_win_rate: Interval;
}

/** 容差覆盖（默认 ε = 0.05）。 */
export interface SpecTolerance {
  readonly l2_win_rate?: number | undefined;
}

/** `by_size` 的一项：按叶子键整体替换（同一键内的子项不做合并）。 */
export interface SpecSizeOverride {
  readonly structure?:
    | {
        readonly seat_cap?: number | null | undefined;
        readonly colors?: Interval | null | undefined;
        readonly dock_slack_min?: number | null | undefined;
      }
    | undefined;
  readonly targets?: { readonly l2_win_rate?: Interval | undefined } | undefined;
  readonly tolerance?: SpecTolerance | undefined;
}

/** 规格（与 Job 参数同形）。 */
export interface SpecInput {
  readonly key: string;
  readonly title: string;
  readonly structure: SpecStructure;
  readonly on_unreachable: UnreachablePolicy;
  readonly targets: SpecTargets;
  readonly tolerance?: SpecTolerance | undefined;
  readonly by_size?: { readonly [K in SizeKey]?: SpecSizeOverride | undefined } | undefined;
}

/** 解析到某个预设尺寸后的规格（默认值已补齐，`by_size` 已套用）。 */
export interface ResolvedSpec {
  readonly key: string;
  readonly title: string;
  readonly size: SizeKey;
  readonly seatCap: number;
  /** 预设尺寸固定的列数（R22）。 */
  readonly columns: number;
  readonly colors: Interval | null;
  readonly layout: string;
  readonly blindMax: number | null;
  readonly dockSlackMin: number | null;
  readonly mechanisms: { readonly [K in MechanismKind]: Interval };
  readonly mechanismUse: MechanismUse;
  readonly onUnreachable: UnreachablePolicy;
  /** L2 胜率目标区间。 */
  readonly target: Interval;
  /** 容差 ε。 */
  readonly tolerance: number;
  /** 尺度 s。 */
  readonly scale: number;
}

/** 一条规格问题：`path` 指到字段，`code` 英文，`message` 中文。调用方一律报 `BEAD_BUS2_SPEC_INVALID`。 */
export interface SpecProblem {
  readonly path: string;
  readonly code: string;
  readonly message: string;
}

/** 由种子抽到的目标点（R32）。 */
export interface Targets {
  readonly l2_win_rate: number;
}
