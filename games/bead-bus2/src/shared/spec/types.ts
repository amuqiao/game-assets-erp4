// 规格（B2-0008 §3，R19、R30、R32、R33、R37）：指标目标区间 + 结构约束，是生产的输入，不是档位。这里是形状的 TS 类型
// （与服务端 zod 合同同形，snake_case 与 Job 参数一致）与解析后的形态；校验在 `check.ts`，解析在 `resolve.ts`。
import type { MechanismKind } from "../rules/mechanisms.ts";
import type { SizeKey } from "../sizes.ts";

/** 闭区间 [lo, hi]。 */
export type Interval = readonly [number, number];

/**
 * 规格目标只有车位压力与关键步数（R37）：安全占比与关键步数相关 −1.00，是同一维度的重复计数，照常计算、写进属性与报告，
 * 但不进损失，也不能写进规格的 `targets`。
 */
export type Metric = "dock_pressure" | "critical";
export const METRICS: readonly Metric[] = ["dock_pressure", "critical"];

/** 只记录、不能作规格目标的读数（R37）：写进规格报 `SPEC_METRIC_RECORD_ONLY`。 */
export const RECORD_ONLY_METRICS: readonly string[] = ["safe_share"];

export type UnreachablePolicy = "nearest" | "reject" | "downgrade";
export const UNREACHABLE_POLICIES: readonly UnreachablePolicy[] = ["nearest", "reject", "downgrade"];

export type MechanismUse = "normal" | "teach";

export type MetricMap<T> = { readonly [M in Metric]?: T | undefined };

export interface SpecStructure {
  /** 单车上限 Smax；null 取预设尺寸的默认值。 */
  readonly seat_cap: number | null;
  /** 颜色区间；null 时 N 在 [尺寸下限, 画作实际颜色数] 内取。 */
  readonly colors: Interval | null;
  /** 排布策略名；null 取 `peel_round_robin`。 */
  readonly layout: string | null;
  /** 盲发上限（硬约束，R41）；null 不约束。 */
  readonly blind_max: number | null;
  /** 可见贪心胜率下限（硬约束，R41）；null 不约束。 */
  readonly p_greedy_min: number | null;
  /** 各机制数量区间（双车按对计）。 */
  readonly mechanisms: { readonly [K in MechanismKind]: Interval };
  readonly mechanism_use: MechanismUse;
}

/** `by_size` 的一项：按叶子键整体替换（同一键内的子项不做合并）。 */
export interface SpecSizeOverride {
  readonly structure?:
    | { readonly seat_cap?: number | null | undefined; readonly colors?: Interval | null | undefined }
    | undefined;
  readonly targets?: MetricMap<Interval> | undefined;
  readonly tolerance?: MetricMap<number> | undefined;
}

/** 规格（与 Job 参数同形）。 */
export interface SpecInput {
  readonly key: string;
  readonly title: string;
  readonly structure: SpecStructure;
  readonly on_unreachable: UnreachablePolicy;
  readonly targets: MetricMap<Interval>;
  readonly tolerance?: MetricMap<number> | undefined;
  readonly weights?: MetricMap<number> | undefined;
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
  readonly pGreedyMin: number | null;
  readonly mechanisms: { readonly [K in MechanismKind]: Interval };
  readonly mechanismUse: MechanismUse;
  readonly onUnreachable: UnreachablePolicy;
  readonly targets: MetricMap<Interval>;
  readonly tolerance: { readonly [M in Metric]: number };
  readonly weights: { readonly [M in Metric]: number };
  readonly scales: { readonly [M in Metric]: number };
}

/** 一条规格问题：`path` 指到字段，`code` 英文，`message` 中文。调用方一律报 `BEAD_BUS2_SPEC_INVALID`。 */
export interface SpecProblem {
  readonly path: string;
  readonly code: string;
  readonly message: string;
}

/** 由种子抽到的目标点（R32）：规格没写的指标不出现。 */
export type Targets = MetricMap<number>;
