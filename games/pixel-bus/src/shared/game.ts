/** 本游戏在 ERP4 中的 id；错误码前缀 `PIXEL_BUS` 与 Job 命名空间 `pixel_bus` 由平台从它推出。 */
export const GAME_ID = "pixel-bus";

/** Job 类型的命名空间（由 id 推出，只用于拼接 Job 类型，如 `${JOB_NAMESPACE}.level_make`）；单测核对它等于 `jobNamespace(GAME_ID)`。 */
export const JOB_NAMESPACE = "pixel_bus";
