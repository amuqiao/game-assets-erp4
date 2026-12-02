// 规格（B2-0008 §3，R19、R30、R33、R37、R41、R47）：「要什么关」= 难度模型 + 档位 + 结构约束，是生产的输入，不是档位。
// 「怎么做」（排布、加难选择、不可达策略、停止规则、局数）不在规格里，写在出关配置（B2-0010 §4）。这里是形状的 TS 类型
// （与服务端 zod 合同同形，snake_case 与 Job 参数一致）与解析后的形态；校验在 `check.ts`，解析在 `resolve.ts`。
import type { MechanismKind } from "../rules/mechanisms.ts";
import type { SizeKey } from "../sizes.ts";

/** 闭区间 [lo, hi]。 */
export type Interval = readonly [number, number];

export type MechanismUse = "normal" | "teach";

/** 难度：已登记的难度模型名与该模型的档位名；区间、容差与尺度都取自模型。 */
export interface SpecDifficulty {
  readonly model: string;
  readonly tier: string;
}

export interface SpecStructure {
  /** 单车上限 Smax；null 取预设尺寸的默认值。 */
  readonly seat_cap: number | null;
  /** 颜色区间；null 时 N = 画作原件颜色数、不合并（R44）。 */
  readonly colors: Interval | null;
  /** 盲发上限（硬约束，R41）；null 不约束。 */
  readonly blind_max: number | null;
  /** 车位余量下限（硬约束，R40、R41）：车位压力 ≤ 5 − 余量；0–4 的整数，null 不约束。 */
  readonly dock_slack_min: number | null;
  /** 各机制数量区间（双车按对计）。 */
  readonly mechanisms: { readonly [K in MechanismKind]: Interval };
  readonly mechanism_use: MechanismUse;
  /** 隧道数字 T 的区间（P2-12）；缺省或 null 取骨架默认 [3, 5]。 */
  readonly tunnel_length?: Interval | null | undefined;
  /** 每关机制总数上限（P2-15，双车按对计）；缺省或 null 不限。 */
  readonly mechanism_max?: number | null | undefined;
}

/** `by_size` 的一项：按叶子键整体替换；只能换档位，不能换模型。 */
export interface SpecSizeOverride {
  readonly structure?:
    | {
        readonly seat_cap?: number | null | undefined;
        readonly colors?: Interval | null | undefined;
        readonly dock_slack_min?: number | null | undefined;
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

/** 解析后的难度：模型名、版本、中文名、档位与其区间，容差 ε 与尺度 s（都取自模型）。 */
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
  readonly blindMax: number | null;
  readonly dockSlackMin: number | null;
  readonly mechanisms: { readonly [K in MechanismKind]: Interval };
  readonly mechanismUse: MechanismUse;
  /** 规格写的隧道数字区间；null 取骨架默认（`TUNNEL_LENGTH_DEFAULT`）。 */
  readonly tunnelLength: Interval | null;
  readonly mechanismMax: number | null;
}

/** 一条规格问题：`path` 指到字段，`code` 英文，`message` 中文。调用方一律报 `BEAD_BUS2_SPEC_INVALID`。 */
export interface SpecProblem {
  readonly path: string;
  readonly code: string;
  readonly message: string;
}
