// 预设只填写生产目标。尺寸不会改变难度或删除机制，启蒙由用户显式选择。
import type { MechanismKind } from "../core/rules/mechanisms.ts";
import type { SpecInput } from "./types.ts";

/** 盲发上限的默认值（R41，暂定）。 */
export const BLIND_MAX_DEFAULT = 1;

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
});

export const SPEC_PRESETS: readonly SpecInput[] = [
  preset("starter", "启蒙", "starter", 2),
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
