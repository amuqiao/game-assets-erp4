// 出关的固定参数（B2-0005 §3、B2-0008、B2-0009 §6）：画作色差门槛、全枚举状态上限与求解预算。规则的上限在
// `core/limits.ts`。

/**
 * 同一张画（同一关）里任意两色的最小 CIEDE2000 色差（B2-0005 §3）。游戏侧令牌 `palette.minDeltaE` 与它同值：
 * 游戏的 `color-check` 以 10 为正常视觉硬门槛，出关在这里保证，不留给游戏兜底。
 */
export const PICTURE_MIN_DELTA_E = 10;

/** 全枚举的可达状态上限，超过即随机胜率用蒙特卡洛（B2-0008 §4、B2-0009 §6）。 */
export const STATE_LIMIT = 200_000;

/** 求解预算（暂定，B2-0008 §4、B2-0009 §6）：快测每次子求解、精测每次子求解、修补失败后的复核搜索。 */
export const NODE_BUDGET = { quick: 20_000, precise: 200_000, verify: 200_000 } as const;

/** 随机胜率的蒙特卡洛局数（B2-0008 §1）。 */
export const ROLLOUTS = 1024;
