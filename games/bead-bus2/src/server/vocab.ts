// 主题与画面设定的取值表（B2-0005 §1、§3.3）：参数、属性枚举、扩写输入与词表共用；纯数据，不依赖别的文件。

/** 主题类型（B2-0005 §1.1）：`object` 角色带着或用着一件东西，`scene` 角色在一个地方；由搭配池决定，扩写据此补环境。 */
export const THEME_KINDS = { object: "道具", scene: "场景" } as const;
export type ThemeKind = keyof typeof THEME_KINDS;

/** 画面设定（B2-0005 §3.3）：同一主题每张可不同；不选由扩写按主题定。 */
export const TIMES_OF_DAY = { day: "白天", dusk: "黄昏", night: "夜晚" } as const;
export const SEASONS = { spring: "春", summer: "夏", autumn: "秋", winter: "冬", snow: "雪", rain: "雨" } as const;
export const MOODS = { cozy: "温馨", lively: "热闹", calm: "宁静", mysterious: "神秘", cheerful: "欢快" } as const;
export type TimeOfDay = keyof typeof TIMES_OF_DAY;
export type Season = keyof typeof SEASONS;
export type Mood = keyof typeof MOODS;
