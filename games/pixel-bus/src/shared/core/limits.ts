// Pixel Bus 规则的固定上限（B2-0002、B2-0003 §1、B2-0005）：关卡格式的读取范围、车位数、调色板大小。
// 只放常量，规则、读取器、求解器、规格与声明都引用这里，不各写一份；出关用的求解预算在 `../limits.ts`。

/** 开局开放的车位数（D3-62，第六车位是道具，不计难度）；求解、见证与全部指标都按它（B2-0002 §4）。 */
export const DOCKS = 5;

/** 单车座位的读取上限（B2-0003 §1）；生成只到规格的单车上限 Smax（预设 15–40）。 */
export const SEAT_MAX = 64;

/** 全游戏调色板的颜色数（R24，B2-0005 §2）。 */
export const PALETTE_SIZE = 51;

/** 关卡格式 `pixel-bus-level@2` 的读取范围（B2-0003 §1）；生成只产五个预设尺寸。 */
export const LEVEL_LIMITS = {
  /** 画作每边 1–64 格。 */
  side: { min: 1, max: 64 },
  /** 1–6 列。 */
  columns: { min: 1, max: 6 },
  /** 座位 1–64。 */
  seats: { min: 1, max: SEAT_MAX },
} as const;
