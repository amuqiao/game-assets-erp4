// 规格（B2-0008 §3，R19、R30、R33、R37、R41、R47）：「要什么关」= 难度模型 + 难度区间 + 结构约束，是生产的输入，不是产品档位。
// 「怎么做」（停止规则、局数）不在规格里，写在出关配置（B2-0010 §4）。这里是形状的 TS 类型
// （与服务端 zod 合同同形，snake_case 与 Job 参数一致）与解析后的形态；校验在 `check.ts`，解析在 `resolve.ts`。
import type { MechanismKind } from "../core/rules/mechanisms.ts";
import type { SizeKey } from "../sizes.ts";

/** 闭区间 [lo, hi]。 */
export type Interval = readonly [number, number];

/** 机制权重：四种机制的非负整数；缺的种类取默认 1（B2-0008 §3）。 */
export type MechanismWeights = { readonly [K in MechanismKind]?: number | undefined };

/**
 * 规格的机制要求（R51，B2-0008 §3）三选一：`null` 无机制；`{ density, weights? }` 常规机制关（密度 = 机制车占本关
 * 车数的比例，双车一对算一个）；`{ teach }` 教学关（只放这一种、恰 1 个）。
 */
export type MechanismsSpec =
  | null
  | { readonly density: Interval; readonly weights?: MechanismWeights | undefined }
  | { readonly teach: MechanismKind };

/** 解析后的机制要求：权重已补齐（缺省各 1）。 */
export type ResolvedMechanisms =
  | null
  | { readonly density: Interval; readonly weights: { readonly [K in MechanismKind]: number } }
  | { readonly teach: MechanismKind };

/** 难度：已登记的难度模型名与该模型的难度区间名；区间、容差与尺度都取自模型。 */
export interface SpecDifficulty {
  readonly model: string;
  readonly tier: string;
}

export interface SpecStructure {
  /** 实际派车步数硬区间，未指定则不限制。 */
  readonly steps?: Interval | null | undefined;
  /** 单车上限 Smax；null 取预设尺寸的默认值。 */
  readonly seat_cap: number | null;
  /** 颜色区间；null 时 N = 画作原件颜色数、不合并（R44）。 */
  readonly colors: Interval | null;
  /** 盲发上限（硬约束，R41）；null 不约束。 */
  readonly blind_max: number | null;
  /** 车位余量下限（硬约束，R40、R41）：车位压力 ≤ 5 − 余量；0–4 的整数，null 不约束。 */
  readonly dock_slack_min: number | null;
  /** 机制要求（R51）：无机制 / 密度区间加权重 / 教学。 */
  readonly mechanisms: MechanismsSpec;
  /** 隧道数字 T 的区间（P2-12）；缺省或 null 取骨架默认 [3, 5]。 */
  readonly tunnel_length?: Interval | null | undefined;
}

/** `by_size` 的一项：按叶子键整体替换；只能换难度区间，不能换模型。 */
export interface SpecSizeOverride {
  readonly structure?:
    | {
        readonly seat_cap?: number | null | undefined;
        readonly colors?: Interval | null | undefined;
        readonly dock_slack_min?: number | null | undefined;
        /** 整体替换顶层机制要求；`null` = 本尺寸无机制。 */
        readonly mechanisms?: MechanismsSpec | undefined;
      }
    | undefined;
  readonly difficulty?: { readonly tier?: string | undefined } | undefined;
}

/** 规格（与 Job 参数同形）。 */
export interface SpecInput {
  readonly key: string;
  readonly title: string;
  readonly difficulty: SpecDifficulty;
  readonly structure: SpecStructure;
  readonly by_size?: { readonly [K in SizeKey]?: SpecSizeOverride | undefined } | undefined;
}

/** 解析后的难度：模型名、版本、中文名、难度区间名与其胜率范围，容差 ε 与尺度 s（都取自模型）。 */
export interface ResolvedDifficulty {
  readonly model: string;
  readonly version: number;
  readonly title: string;
  readonly tier: string;
  readonly interval: Interval;
  readonly tolerance: number;
  readonly scale: number;
}

/** 解析到某个预设尺寸后的规格（默认值已补齐，`by_size` 已套用）。 */
export interface ResolvedSpec {
  readonly key: string;
  readonly title: string;
  readonly size: SizeKey;
  readonly difficulty: ResolvedDifficulty;
  readonly seatCap: number;
  /** 预设尺寸固定的列数（R22）。 */
  readonly columns: number;
  readonly colors: Interval | null;
  readonly steps: Interval | null;
  readonly blindMax: number | null;
  readonly dockSlackMin: number | null;
  readonly mechanisms: ResolvedMechanisms;
  /** 规格写的隧道数字区间；null 取骨架默认（`TUNNEL_LENGTH_DEFAULT`）。 */
  readonly tunnelLength: Interval | null;
}

/** 一条规格问题：`path` 指到字段，`code` 英文，`message` 中文。调用方一律报 `PIXEL_BUS_SPEC_INVALID`。 */
export interface SpecProblem {
  readonly path: string;
  readonly code: string;
  readonly message: string;
}
