// 产品档位的默认阶梯（B2-0011 §1，暂定）：档位是关卡件的分级，由平台阶梯在建件时按属性判定（ADR-0023 §4），可在工作台
// 运行时修改并试算；这里只是代码默认（`default_grades`）。从上到下取第一个满足的档；组间或、组内且。定档只用难度模型
// 胜率 `win_rate`（规格的唯一目标）与机制计数，所有尺寸共用一组阈值；错误成本、信息代价、结构读数与规模量只记录（R4）。
//   胜率只在同一难度模型内可比（B2-0008 §7.3）：阶梯按模型分组，每个已登记模型 m 在每档各有自己的组，每一组都带
//   `difficulty_model = m`（含只看机制数的组）；没进阶梯的模型的关落 UNGRADED，不会被别的模型的阈值误判。
//   阈值取在模型档位区间之间空档的中点（`hard` 与 `regular` 之间、`regular` 与 `easy` 之间），区间改写后阈值跟着改。
//   区间开闭：`win_rate` 存三位小数（B2-0003 §4），阶梯一律左闭右开 [lo, hi)，最上一档右端取 1 且闭合。平台的
//   RANGE 两端都闭（ADR-0023 §3），所以 [lo, hi) 写成 { min: lo, max: hi − 0.001 }——在三位小数的值上二者等价。
//   `win_rate` 缺失（未精测）的关条件不成立，自然落 UNGRADED。条件与平台 `Condition` 同形（这里不依赖 SDK，服务端
//   原样交给阶梯声明）。
import { DIFFICULTY_MODELS, type DifficultyModel } from "./difficulty/index.ts";
import type { Interval } from "./spec/types.ts";

export type TierId = "teach" | "challenge" | "casual" | "intro";

/** 一个属性条件（平台 `Condition` 的子集：等值与数值闭区间）。 */
export type TierCondition =
  | { readonly attribute: string; readonly op: "EQ"; readonly value: number | boolean | string }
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

/** `win_rate` 的存储精度（三位小数）。 */
export const WIN_RATE_PRECISION = 0.001;

const round3 = (v: number) => Math.round(v * 1000) / 1000;
const midpoint = (lowerHi: number, upperLo: number) => round3((lowerHi + upperLo) / 2);

function tierOf(model: DifficultyModel, tier: string): Interval {
  const interval = model.tiers[tier];
  if (interval === undefined) throw new Error(`difficulty model ${model.key} has no ${tier} tier for the ladder`);
  return interval;
}

/** 一个模型的阶梯阈值：挑战 / 休闲之间（`hard` 上端与 `regular` 下端的中点）、休闲 / 入门之间（`regular` 与 `easy`）。 */
export function tierThresholds(model: DifficultyModel): { readonly challenge: number; readonly casual: number } {
  return {
    challenge: midpoint(tierOf(model, "hard")[1], tierOf(model, "regular")[0]),
    casual: midpoint(tierOf(model, "regular")[1], tierOf(model, "easy")[0]),
  };
}

const eq = (attribute: string, value: number | boolean | string): TierCondition => ({ attribute, op: "EQ", value });
const atLeast = (attribute: string, min: number): TierCondition => ({ attribute, op: "RANGE", value: { min } });
/** 左闭右开 [lo, hi)（三位小数，见文件头）；`hi = 1` 时右端闭合。 */
const rateIn = (lo: number, hi: number): TierCondition => ({
  attribute: "win_rate",
  op: "RANGE",
  value: { min: lo, max: hi >= 1 ? 1 : round3(hi - WIN_RATE_PRECISION) },
});

/** 一个模型在各档的条件组（每组都带 `difficulty_model = m`）。 */
function modelGroups(model: DifficultyModel): Readonly<Record<TierId, readonly (readonly TierCondition[])[]>> {
  const { challenge, casual } = tierThresholds(model);
  const m = eq("difficulty_model", model.key);
  return {
    teach: [[m, eq("mech_total", 1), eq("mech_kinds", 1), rateIn(casual, 1), eq("teach_ok", true)]],
    challenge: [[m, rateIn(0, challenge)]],
    casual: [
      [m, rateIn(challenge, casual)],
      [m, atLeast("mech_total", 2)],
    ],
    intro: [[m, rateIn(casual, 1), eq("mech_total", 0)]],
  };
}

const TIER_TITLES: readonly (readonly [TierId, string])[] = [
  ["teach", "教学"],
  ["challenge", "挑战"],
  ["casual", "休闲"],
  ["intro", "入门"],
];

/** 默认阶梯，按判定顺序（教学 → 挑战 → 休闲 → 入门）；每档依次排各登记模型的组。 */
export const TIERS: readonly Tier[] = TIER_TITLES.map(([id, title]) => ({
  id,
  title,
  groups: DIFFICULTY_MODELS.entries.flatMap((model) => modelGroups(model)[id]),
}));

export const TIER_IDS: readonly TierId[] = TIERS.map((t) => t.id);

export function tierById(id: TierId): Tier {
  const tier = TIERS.find((t) => t.id === id);
  if (tier === undefined) throw new RangeError(`unknown tier ${id}`);
  return tier;
}
