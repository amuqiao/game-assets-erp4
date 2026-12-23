// 规格预设（B2-0008 §3 表，暂定，R42）：都用难度模型 `l2`，难度区间见 `difficulty/l2.ts`。手感「看得见、要想、留余地」
// （R40）：常规至少留 1 个车位，难关可以不留。全部预设盲发上限 1、颜色区间不写（R44），并对 17×18（无难度的入门关，
// R39）统一用 `by_size`：`starter` 区间、车位余量 2；难度预设另带 `mechanisms: null`（R51 叠加机制后 17×18 仍无机制）。
// 预设只按难度给，机制用 Job 参数 `mechanisms`（轻 / 中 / 重）叠加（B2-0008 §3）。
import type { MechanismKind } from "../core/rules/mechanisms.ts";
import type { SpecInput, SpecSizeOverride } from "./types.ts";

/** 盲发上限的默认值（R41，暂定）。 */
export const BLIND_MAX_DEFAULT = 1;

/** 17×18 的入门覆盖（R39）：颜色下限仍为 2，不改。教学预设用这份（机制要求不覆盖，17×18 照样出教学关）。 */
export const INTRO_17X18: SpecSizeOverride = {
  structure: { dock_slack_min: 2 },
  difficulty: { tier: "starter" },
};

/** 难度预设的 17×18 覆盖：入门要求之外 `mechanisms: null`，叠加机制后 17×18 仍是无机制的入门关（R39、R51）。 */
export const INTRO_17X18_PLAIN: SpecSizeOverride = {
  structure: { ...INTRO_17X18.structure, mechanisms: null },
  difficulty: INTRO_17X18.difficulty,
};

const preset = (
  key: string,
  title: string,
  tier: string,
  slack: number,
  teach: MechanismKind | null = null,
): SpecInput => ({
  key,
  title,
  difficulty: { model: "l2", tier },
  structure: {
    seat_cap: null,
    colors: null,
    blind_max: BLIND_MAX_DEFAULT,
    dock_slack_min: slack,
    mechanisms: teach === null ? null : { teach },
  },
  by_size: { s17x18: teach === null ? INTRO_17X18_PLAIN : INTRO_17X18 },
});

export const SPEC_PRESETS: readonly SpecInput[] = [
  preset("easy", "轻松", "easy", 2),
  preset("regular", "常规", "regular", 1),
  preset("hard", "难", "hard", 0),
  preset("teach-freeze", "引入冰冻", "tutorial", 3, "freeze"),
  preset("teach-mystery", "引入神秘", "tutorial", 3, "mystery"),
  preset("teach-tunnel", "引入隧道", "tutorial", 3, "tunnel"),
  preset("teach-pair", "引入双车", "tutorial", 3, "pair"),
];

/** 预设在参数选项里的用法提示（R40：常规是主力，难关只作少量）。 */
export const SPEC_PRESET_HINTS: { readonly [key: string]: string } = { regular: "主力", hard: "少量" };

/** 内联规格（不是预设）在关卡属性 `spec_key` 与名称里的值。 */
export const CUSTOM_SPEC_KEY = "custom";

/** 关卡属性 `spec_key` 的取值：各预设，加「自定义」（B2-0003 §4）。 */
export const SPEC_KEY_VALUES: readonly { readonly value: string; readonly title: string }[] = [
  ...SPEC_PRESETS.map((spec) => ({ value: spec.key, title: spec.title })),
  { value: CUSTOM_SPEC_KEY, title: "自定义" },
];

/** 规格参数对应的 `spec_key`：参数是预设（预设表里的那一份）取预设名，内联规格是 `custom`。 */
export const specKeyOf = (spec: SpecInput): string => (SPEC_PRESETS.includes(spec) ? spec.key : CUSTOM_SPEC_KEY);

/** `spec_key` 的中文名（「常规」「自定义」）。 */
export function specKeyTitle(key: string): string {
  const entry = SPEC_KEY_VALUES.find((v) => v.value === key);
  if (entry === undefined) throw new RangeError(`unknown spec key ${key}`);
  return entry.title;
}

export function specPreset(key: string): SpecInput {
  const spec = SPEC_PRESETS.find((s) => s.key === key);
  if (spec === undefined) throw new RangeError(`unknown spec preset ${key}`);
  return spec;
}
