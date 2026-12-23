// 写进数据的格式名：原件、交付包里都带着这些字符串，是数据合同，不是可随意改的标识。
// 每个值都写成字面量，不从 GAME_ID 拼出来；改动任何一个值，都必须同时提供旧数据的升级步骤。
// 关卡格式 `pixel-bus-level@2`、`pixel-bus-published-level@2` 与规则版本在锁定副本 `core/` 内，不在此定义。
// 金样本见 test/unit/formats.test.ts。

/** 程序动效配置（`procedural_motion` 原件）。 */
export const MOTION_FORMAT = "pixel-bus.motion@1";
/** 外观组合文档。 */
export const SKIN_SELECTION_FORMAT = "pixel-bus.skin-selection/1";
/** 调色板面孔素材的交付标记。 */
export const PALETTE_FACE_FORMAT = "pixel-bus.palette-face@1";
/** 关卡交付包清单。 */
export const PACK_FORMAT = "pixel-bus-pack@4";
/** 已发布的关卡册。 */
export const LEVEL_EXPORT_FORMAT = "pixel-bus.client";
