// 规格预设（B2-0008 §3 表，暂定，R42）。目标只有车位压力与关键步数（R37）。手感「看得见、要想、留余地」（R40）：主力
// `regular` 车位压力 3–4（留 1–2 个车位容错）、关键步数中等；`dock5` 只作少量挑战关。全部预设带信息维度的硬约束
// （R41）：盲发上限 1、可见贪心胜率下限 0.10。17×18 是无难度的入门关（R39）：各预设对它统一用 `by_size`，目标
// 「车位压力 [1, 2]、关键步数 [0, 0]」。
// 带机制的预设（teach-*、mixed*）在 P1 过不了 `checkSpec`（机制尚未实现），保留在表里供 P2 直接启用。
import type { MechanismKind } from "../rules/mechanisms.ts";
import type { Interval, SpecInput, SpecSizeOverride } from "./types.ts";

const NONE: { readonly [K in MechanismKind]: Interval } = {
  freeze: [0, 0],
  pair: [0, 0],
  mystery: [0, 0],
  tunnel: [0, 0],
};

/** 17×18 的入门目标（R39）：颜色下限仍为 2，不改。 */
/** 信息维度的硬约束默认值（R41，暂定）。 */
export const BLIND_MAX_DEFAULT = 1;
export const P_GREEDY_MIN_DEFAULT = 0.1;

export const INTRO_17X18: SpecSizeOverride = { targets: { dock_pressure: [1, 2], critical: [0, 0] } };

const preset = (
  key: string,
  title: string,
  dock: Interval,
  critical: Interval,
  mechanisms: { readonly [K in MechanismKind]?: Interval } = {},
  use: "normal" | "teach" = "normal",
): SpecInput => ({
  key,
  title,
  structure: {
    seat_cap: null,
    colors: null,
    layout: null,
    blind_max: BLIND_MAX_DEFAULT,
    p_greedy_min: P_GREEDY_MIN_DEFAULT,
    mechanisms: { ...NONE, ...mechanisms },
    mechanism_use: use,
  },
  on_unreachable: "nearest",
  targets: { dock_pressure: dock, critical },
  weights: { dock_pressure: 2 },
  by_size: { s17x18: INTRO_17X18 },
});

export const SPEC_PRESETS: readonly SpecInput[] = [
  preset("easy", "最易附近", [1, 2], [0, 1]),
  preset("regular", "常规（主力）", [3, 4], [3, 6]),
  preset("dock3", "要想", [3, 3], [2, 5]),
  preset("dock4", "紧", [4, 4], [3, 8]),
  preset("dock5", "挑战（少量）", [5, 5], [6, 14]),
  preset("teach-freeze", "引入冰冻", [1, 2], [0, 2], { freeze: [1, 1] }, "teach"),
  preset("teach-mystery", "引入神秘", [1, 2], [0, 2], { mystery: [1, 1] }, "teach"),
  preset("teach-tunnel", "引入隧道", [1, 2], [0, 2], { tunnel: [1, 1] }, "teach"),
  preset("teach-pair", "引入双车", [2, 2], [0, 2], { pair: [1, 1] }, "teach"),
  preset("mixed3", "带机制、要想", [3, 3], [2, 6], {
    freeze: [0, 2],
    pair: [0, 1],
    mystery: [0, 1],
    tunnel: [0, 1],
  }),
  preset("mixed4", "带机制、紧", [4, 4], [4, 10], {
    freeze: [1, 3],
    pair: [0, 2],
    mystery: [0, 2],
    tunnel: [0, 2],
  }),
];

export function specPreset(key: string): SpecInput {
  const spec = SPEC_PRESETS.find((s) => s.key === key);
  if (spec === undefined) throw new RangeError(`unknown spec preset ${key}`);
  return spec;
}
