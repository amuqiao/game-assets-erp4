// 产品档位的默认阶梯（B2-0011 §1，暂定）：档位是关卡件的分级，由平台阶梯在建件时按属性判定（ADR-0023 §4），可在工作台
// 运行时修改并试算；这里只是代码默认（`default_grades`）。从上到下取第一个满足的档；组间或、组内且。定档只用 L2 胜率
// （规格的唯一目标，R37）与机制计数，所有尺寸共用一组阈值；错误成本、信息代价、结构读数与规模量只记录（R4）。
//   阈值取在规格预设区间之间空档的中点（`hard` 与 `regular` 之间、`regular` 与 `easy` 之间），预设改了阈值跟着改。
//   区间开闭：`l2_win_rate` 存三位小数（B2-0003 §4），阶梯一律左闭右开 [lo, hi)，最上一档右端取 1 且闭合。平台的
//   RANGE 两端都闭（ADR-0023 §3），所以 [lo, hi) 写成 { min: lo, max: hi − 0.001 }——在三位小数的值上二者等价。
//   `l2_win_rate` 缺失（未精测）的关条件不成立，自然落 UNGRADED。条件与平台 `Condition` 同形（这里不依赖 SDK，服务端
//   原样交给阶梯声明）。
import { specPreset } from "./spec/presets.ts";

export type TierId = "teach" | "challenge" | "casual" | "intro";

/** 一个属性条件（平台 `Condition` 的子集：等值与数值闭区间）。 */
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

/** `l2_win_rate` 的存储精度（三位小数）。 */
export const L2_PRECISION = 0.001;

const round3 = (v: number) => Math.round(v * 1000) / 1000;
const midpoint = (lowerHi: number, upperLo: number) => round3((lowerHi + upperLo) / 2);

/** 阶梯阈值：挑战 / 休闲之间（`hard` 上端与 `regular` 下端的中点）、休闲 / 入门之间（`regular` 与 `easy`）。 */
export const TIER_THRESHOLDS = {
  challenge: midpoint(specPreset("hard").targets.l2_win_rate[1], specPreset("regular").targets.l2_win_rate[0]),
  casual: midpoint(specPreset("regular").targets.l2_win_rate[1], specPreset("easy").targets.l2_win_rate[0]),
} as const;

const eq = (attribute: string, value: number | boolean): TierCondition => ({ attribute, op: "EQ", value });
const atLeast = (attribute: string, min: number): TierCondition => ({ attribute, op: "RANGE", value: { min } });
/** 左闭右开 [lo, hi)（三位小数，见文件头）；`hi = 1` 时右端闭合。 */
const l2In = (lo: number, hi: number): TierCondition => ({
  attribute: "l2_win_rate",
  op: "RANGE",
  value: { min: lo, max: hi >= 1 ? 1 : round3(hi - L2_PRECISION) },
});

/** 默认阶梯，按判定顺序（教学 → 挑战 → 休闲 → 入门）。 */
export const TIERS: readonly Tier[] = [
  {
    id: "teach",
    title: "教学",
    groups: [[eq("mech_total", 1), eq("mech_kinds", 1), l2In(TIER_THRESHOLDS.casual, 1), eq("teach_ok", true)]],
  },
  { id: "challenge", title: "挑战", groups: [[l2In(0, TIER_THRESHOLDS.challenge)]] },
  {
    id: "casual",
    title: "休闲",
    groups: [[l2In(TIER_THRESHOLDS.challenge, TIER_THRESHOLDS.casual)], [atLeast("mech_total", 2)]],
  },
  { id: "intro", title: "入门", groups: [[l2In(TIER_THRESHOLDS.casual, 1), eq("mech_total", 0)]] },
];

export const TIER_IDS: readonly TierId[] = TIERS.map((t) => t.id);

export function tierById(id: TierId): Tier {
  const tier = TIERS.find((t) => t.id === id);
  if (tier === undefined) throw new RangeError(`unknown tier ${id}`);
  return tier;
}
