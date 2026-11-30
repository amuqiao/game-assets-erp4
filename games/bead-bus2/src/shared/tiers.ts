// 产品档位的默认阶梯（B2-0011 §1，暂定）：档位是关卡件的分级，由平台阶梯在建件时按属性判定（ADR-0023 §4），可在工作台
// 运行时修改并试算；这里只是代码默认（`default_grades`）。从上到下取第一个满足的档；组间或、组内且。定档只用结构指标
// （车位压力、安全占比、关键步数）与机制计数，信息指标只记录（R4）。`dock_pressure` 未知（属性缺失）的关条件不成立，
// 自然落 UNGRADED。条件与平台 `Condition` 同形（这里不依赖 SDK，服务端原样交给阶梯声明）。

export type TierId = "teach" | "challenge" | "casual" | "intro";

/** 一个属性条件（平台 `Condition` 的子集：等值与数值区间）。 */
export type TierCondition =
  | { readonly attribute: string; readonly op: "EQ"; readonly value: number | boolean }
  | {
      readonly attribute: string;
      readonly op: "RANGE";
      readonly value: { readonly min?: number; readonly max?: number };
    };

export interface Tier {
  readonly id: TierId;
  readonly title: string;
  /** 组间或、组内且。 */
  readonly groups: readonly (readonly TierCondition[])[];
}

const eq = (attribute: string, value: number | boolean): TierCondition => ({ attribute, op: "EQ", value });
const atMost = (attribute: string, max: number): TierCondition => ({ attribute, op: "RANGE", value: { max } });
const atLeast = (attribute: string, min: number): TierCondition => ({ attribute, op: "RANGE", value: { min } });

/** 默认阶梯，按判定顺序（教学 → 挑战 → 休闲 → 入门）。 */
export const TIERS: readonly Tier[] = [
  {
    id: "teach",
    title: "教学",
    groups: [[eq("mech_total", 1), eq("mech_kinds", 1), atMost("dock_pressure", 2), eq("teach_ok", true)]],
  },
  {
    id: "challenge",
    title: "挑战",
    groups: [[atLeast("dock_pressure", 4), atMost("safe_share", 0.7)], [eq("dock_pressure", 5)]],
  },
  {
    id: "casual",
    title: "休闲",
    groups: [
      [eq("dock_pressure", 3)],
      [atMost("dock_pressure", 2), atLeast("critical", 2)],
      [atLeast("mech_total", 2)],
    ],
  },
  {
    id: "intro",
    title: "入门",
    groups: [[atMost("dock_pressure", 2), atMost("critical", 1), eq("mech_total", 0)]],
  },
];

export const TIER_IDS: readonly TierId[] = TIERS.map((t) => t.id);

export function tierById(id: TierId): Tier {
  const tier = TIERS.find((t) => t.id === id);
  if (tier === undefined) throw new RangeError(`unknown tier ${id}`);
  return tier;
}
