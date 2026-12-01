// 规格预设（B2-0008 §3 表，暂定，R42）：目标只有 L2 胜率（R37），区间取自原型分布的粗分档，正式值按 B2-0014 §5 在
// 开发集上取分位数后改写。手感「看得见、要想、留余地」（R40）：常规至少留 1 个车位，难关可以不留。全部预设盲发上限 1、
// 颜色区间不写（R44），并对 17×18（无难度的入门关，R39）统一用 `by_size`：L2 [0.9, 1]、车位余量 2。
// 带机制的预设（teach-*、mixed*）在 P1 过不了 `checkSpec`（机制尚未实现），保留在表里供 P2 直接启用。
import type { MechanismKind } from "../rules/mechanisms.ts";
import type { Interval, SpecInput, SpecSizeOverride } from "./types.ts";

const NONE: { readonly [K in MechanismKind]: Interval } = {
  freeze: [0, 0],
  pair: [0, 0],
  mystery: [0, 0],
  tunnel: [0, 0],
};

/** 盲发上限的默认值（R41，暂定）。 */
export const BLIND_MAX_DEFAULT = 1;

/** 17×18 的入门覆盖（R39）：颜色下限仍为 2，不改。 */
export const INTRO_17X18: SpecSizeOverride = {
  structure: { dock_slack_min: 2 },
  targets: { l2_win_rate: [0.9, 1] },
};

const preset = (
  key: string,
  title: string,
  l2: Interval,
  slack: number,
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
    dock_slack_min: slack,
    mechanisms: { ...NONE, ...mechanisms },
    mechanism_use: use,
  },
  on_unreachable: "nearest",
  targets: { l2_win_rate: l2 },
  by_size: { s17x18: INTRO_17X18 },
});

export const SPEC_PRESETS: readonly SpecInput[] = [
  preset("easy", "轻松", [0.8, 0.95], 2),
  preset("regular", "常规（主力）", [0.5, 0.75], 1),
  preset("hard", "难（少量）", [0.25, 0.45], 0),
  preset("teach-freeze", "引入冰冻", [0.85, 1], 3, { freeze: [1, 1] }, "teach"),
  preset("teach-mystery", "引入神秘", [0.85, 1], 3, { mystery: [1, 1] }, "teach"),
  preset("teach-tunnel", "引入隧道", [0.85, 1], 3, { tunnel: [1, 1] }, "teach"),
  preset("teach-pair", "引入双车", [0.85, 1], 3, { pair: [1, 1] }, "teach"),
  preset("mixed", "带机制、常规", [0.5, 0.75], 1, { freeze: [0, 2], pair: [0, 1], mystery: [0, 1], tunnel: [0, 1] }),
  preset("mixed-hard", "带机制、难", [0.25, 0.45], 0, {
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
