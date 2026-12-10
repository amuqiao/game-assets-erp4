// 册内节奏曲线（B2-0011 §3，暂定，改编自旧版 D3 曲线）：只在分配与导出里用，不进生产（生产按规格 + 种子，R32）。
// 第 k 个关卡格取第 k 行：先走初始 16 行，之后循环 4 行。每行要一个档位、预设尺寸（一个或相邻几个）与各机制数量；
// 「可有」的机制不设约束。先教后用（D3-31）由行保证：某机制的教学行之前，各行该机制数量为 0。
import type { MechanismKind } from "./core/rules/mechanisms.ts";
import type { SizeKey } from "./sizes.ts";
import type { TierId } from "./tiers.ts";

/** 闭区间 [lo, hi]。 */
export type CountRange = readonly [number, number];

export interface CurveRowSpec {
  readonly key: string;
  /** 这一行在节奏里的作用（只给人看）。 */
  readonly role: string;
  readonly tier: TierId;
  /** 允许的预设尺寸（一个，或相邻几个）。 */
  readonly sizes: readonly SizeKey[];
  /** 各机制数量；没写的机制「可有」（不约束）。 */
  readonly mechanisms: { readonly [K in MechanismKind]?: CountRange };
}

const NONE = { freeze: [0, 0], pair: [0, 0], mystery: [0, 0], tunnel: [0, 0] } as const;
const ONLY = (kind: MechanismKind) => ({ ...NONE, [kind]: [1, 1] as const });

const row = (
  key: string,
  role: string,
  tier: TierId,
  sizes: readonly SizeKey[],
  mechanisms: CurveRowSpec["mechanisms"],
): CurveRowSpec => ({ key, role, tier, sizes, mechanisms });

/** 冰冻 0–2，其余 0（第 4、5 行）。 */
const FREEZE_ONLY = { ...NONE, freeze: [0, 2] } as const;
/** 冰冻 0–2、双车 0–1，其余 0（第 7–9 行）。 */
const FREEZE_PAIR = { ...NONE, freeze: [0, 2], pair: [0, 1] } as const;
/** 隧道 0，其余可有（第 11、12 行）。 */
const NO_TUNNEL = { tunnel: [0, 0] } as const;
/** 全部可有。 */
const ANY = {} as const;

export const INITIAL_ROWS: readonly CurveRowSpec[] = [
  row("r1", "上手", "intro", ["s17x18"], NONE),
  row("r2", "上手", "intro", ["s24x28"], NONE),
  row("r3", "教学：冰冻", "teach", ["s24x28", "s30x32"], ONLY("freeze")),
  row("r4", "常规", "casual", ["s30x32"], FREEZE_ONLY),
  row("r5", "常规", "casual", ["s30x32"], FREEZE_ONLY),
  row("r6", "教学：双车", "teach", ["s30x32"], ONLY("pair")),
  row("r7", "常规", "casual", ["s38x42"], FREEZE_PAIR),
  row("r8", "常规", "casual", ["s38x42"], FREEZE_PAIR),
  row("r9", "难关", "challenge", ["s38x42"], FREEZE_PAIR),
  row("r10", "教学：神秘", "teach", ["s30x32"], ONLY("mystery")),
  row("r11", "常规", "casual", ["s38x52"], NO_TUNNEL),
  row("r12", "难关", "challenge", ["s38x52"], NO_TUNNEL),
  row("r13", "喘息", "intro", ["s30x32"], NONE),
  row("r14", "教学：隧道", "teach", ["s30x32"], ONLY("tunnel")),
  row("r15", "常规", "casual", ["s38x52"], ANY),
  row("r16", "常规", "casual", ["s38x52"], ANY),
];

export const CYCLE_ROWS: readonly CurveRowSpec[] = [
  row("c1", "常规", "casual", ["s38x52"], ANY),
  row("c2", "常规", "casual", ["s38x52"], ANY),
  row("c3", "难关", "challenge", ["s38x52"], ANY),
  row("c4", "喘息", "intro", ["s30x32"], NONE),
];
