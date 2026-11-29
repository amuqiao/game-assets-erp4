// 珠车 2 的固定上限（B2-0002、B2-0003、B2-0005、B2-0006）：关卡格式的读取范围、车位数、调色板大小、全枚举状态上限。
// 只放常量，读取器、求解器与声明都引用这里，不各写一份。

/** 开局开放的车位数（D3-62，第六车位是道具，不计难度）。 */
export const DOCKS = 5;

/** 单车座位硬上限（B2-0008 §1）。 */
export const SEAT_MAX = 12;

/** 全游戏调色板的颜色数（移植 ERP3 的 25 色，B2-0005 §3）。 */
export const PALETTE_SIZE = 25;

/** 关卡格式 `bead-bus2-level@1` 的读取范围（B2-0003 §1）；生成只用其中一部分。 */
export const LEVEL_LIMITS = {
  /** 画作每边 1–32 格。 */
  side: { min: 1, max: 32 },
  /** 1–6 列。 */
  columns: { min: 1, max: 6 },
  /** 等待上限 1–4。 */
  waitCapacity: { min: 1, max: 4 },
} as const;

/** 全枚举的可达状态上限，超过即用便宜档读数（B2-0006 §4、B2-0007）。 */
export const STATE_LIMIT = 200_000;

/** 生成画作的短边下限（B2-0005 §3 第 3 步）。 */
export const ARTWORK_SHORT_SIDE_MIN = 4;
