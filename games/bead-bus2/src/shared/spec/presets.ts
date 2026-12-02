// 规格预设（B2-0008 §3 表，暂定，R42）：都用难度模型 `l2`，档位区间见 `difficulty/l2.ts`。手感「看得见、要想、留余地」
// （R40）：常规至少留 1 个车位，难关可以不留。全部预设盲发上限 1、颜色区间不写（R44），并对 17×18（无难度的入门关，
// R39）统一用 `by_size`：`starter` 档、车位余量 2。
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
  difficulty: { tier: "starter" },
};

const preset = (
  key: string,
  title: string,
  tier: string,
  slack: number,
  mechanisms: { readonly [K in MechanismKind]?: Interval } = {},
  use: "normal" | "teach" = "normal",
  max: number | null = null,
): SpecInput => ({
  key,
  title,
  difficulty: { model: "l2", tier },
  structure: {
    seat_cap: null,
    colors: null,
    blind_max: BLIND_MAX_DEFAULT,
    dock_slack_min: slack,
    mechanisms: { ...NONE, ...mechanisms },
    mechanism_use: use,
    ...(max === null ? {} : { mechanism_max: max }),
  },
  by_size: { s17x18: INTRO_17X18 },
});

export const SPEC_PRESETS: readonly SpecInput[] = [
  preset("easy", "轻松", "easy", 2),
  preset("regular", "常规（主力）", "regular", 1),
  preset("hard", "难（少量）", "hard", 0),
  preset("teach-freeze", "引入冰冻", "tutorial", 3, { freeze: [1, 1] }, "teach"),
  preset("teach-mystery", "引入神秘", "tutorial", 3, { mystery: [1, 1] }, "teach"),
  preset("teach-tunnel", "引入隧道", "tutorial", 3, { tunnel: [1, 1] }, "teach"),
  preset("teach-pair", "引入双车", "tutorial", 3, { pair: [1, 1] }, "teach"),
  preset(
    "mixed",
    "带机制、常规",
    "regular",
    1,
    { freeze: [0, 2], pair: [0, 1], mystery: [0, 1], tunnel: [0, 1] },
    "normal",
    3,
  ),
  preset(
    "mixed-hard",
    "带机制、难",
    "hard",
    0,
    { freeze: [1, 3], pair: [0, 2], mystery: [0, 2], tunnel: [0, 2] },
    "normal",
    5,
  ),
];

export function specPreset(key: string): SpecInput {
  const spec = SPEC_PRESETS.find((s) => s.key === key);
  if (spec === undefined) throw new RangeError(`unknown spec preset ${key}`);
  return spec;
}
