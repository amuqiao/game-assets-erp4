// 主题与画面设定的取值表（B2-0005 §1、§3.3）：参数、属性枚举、扩写输入与词表共用；纯数据，不依赖别的文件。

/** 主题类型（B2-0005 §1）：给扩写定要不要背景、分几层；不限定尺寸。 */
export const THEME_KINDS = { object: "单物件", scene: "场景" } as const;
/** 题材（B2-0005 §1）：按内容分类，供筛选、统计与组册；可加值。 */
export const THEME_CATEGORIES = {
  landscape: "风景",
  ocean: "海洋",
  plant: "植物",
  animal: "动物",
  food: "食物",
  building: "建筑",
  vehicle: "交通",
  item: "物品",
  toy: "玩具",
  festival: "节日",
  space: "太空",
  fairy_tale: "童话",
  sport: "运动",
} as const;
export type ThemeKind = keyof typeof THEME_KINDS;
export type ThemeCategory = keyof typeof THEME_CATEGORIES;

/** 画面设定（B2-0005 §3.3）：同一主题每张可不同；不选由扩写按主题定。 */
export const TIMES_OF_DAY = { day: "白天", dusk: "黄昏", night: "夜晚" } as const;
export const SEASONS = { spring: "春", summer: "夏", autumn: "秋", winter: "冬", snow: "雪", rain: "雨" } as const;
export const MOODS = { cozy: "温馨", lively: "热闹", calm: "宁静", mysterious: "神秘", cheerful: "欢快" } as const;
export type TimeOfDay = keyof typeof TIMES_OF_DAY;
export type Season = keyof typeof SEASONS;
export type Mood = keyof typeof MOODS;
