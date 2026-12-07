// 珠车 2 的固定上限（B2-0002、B2-0003 §1、B2-0005、B2-0009 §6）：关卡格式的读取范围、车位数、调色板大小、
// 全枚举状态上限与求解预算。只放常量，读取器、求解器、规格与声明都引用这里，不各写一份。

/** 开局开放的车位数（D3-62，第六车位是道具，不计难度）；求解、见证与全部指标都按它（B2-0002 §4）。 */
export const DOCKS = 5;

/** 单车座位的读取上限（B2-0003 §1）；生成只到规格的单车上限 Smax（预设 15–45）。 */
export const SEAT_MAX = 64;

/** 全游戏调色板的颜色数（R24，B2-0005 §2）。 */
export const PALETTE_SIZE = 51;

/** 同一张画里任意两色的最小 CIEDE2000 色差（B2-0005 §3；竞品同图最小色差的 P10）。 */
export const PICTURE_MIN_DELTA_E = 7;

/** 关卡格式 `bead-bus2-level@2` 的读取范围（B2-0003 §1）；生成只产五个预设尺寸。 */
export const LEVEL_LIMITS = {
  /** 画作每边 1–64 格。 */
  side: { min: 1, max: 64 },
  /** 1–6 列。 */
  columns: { min: 1, max: 6 },
  /** 座位 1–64。 */
  seats: { min: 1, max: SEAT_MAX },
} as const;

/** 全枚举的可达状态上限，超过即随机胜率用蒙特卡洛（B2-0008 §4、B2-0009 §6）。 */
export const STATE_LIMIT = 200_000;

/** 求解预算（暂定，B2-0008 §4、B2-0009 §6）：快测每次子求解、精测每次子求解、修补失败后的复核搜索。 */
export const NODE_BUDGET = { quick: 20_000, precise: 200_000, verify: 200_000 } as const;

/** 随机胜率的蒙特卡洛局数（B2-0008 §1）。 */
export const ROLLOUTS = 1024;
