// 画布尺寸与试玩器自己的界面部件（浮窗按钮、重来）。舞台几何（画作、车位、列、道具栏）在共用的参考舞台
// `src/shared/play/stage.ts` 的 `StageLayout`，呈现时间线按它算路程，这里只加呈现时间线不管的界面。
import { DEFAULT_LAYOUT, type Rect, STAGE_SIZE } from "../../src/shared/index.ts";

/** 报给宿主的逻辑尺寸（参考设备 390×844，B2-0009 §4 `SIZE` 按参考设备宽高比）。 */
export const LOGICAL_SIZE = STAGE_SIZE;
/** 画布按逻辑尺寸的 2 倍画、由 CSS 缩回（FIT），高分屏清晰（ADR-0029 §1）。 */
export const RENDER_SCALE = 2;
export const CANVAS_SIZE = { width: LOGICAL_SIZE.width * RENDER_SCALE, height: LOGICAL_SIZE.height * RENDER_SCALE };

const HUD = DEFAULT_LAYOUT.hud;

/** 顶栏右侧的「重来」。 */
export const RESTART_BUTTON: Rect = { x: HUD.x + HUD.w - 64, y: HUD.y + 4, w: 64, h: HUD.h - 8 };

/** 浮窗（复活、通关、失败）。 */
export const POPUP: Rect = { x: 45, y: 290, w: 300, h: 200 };
/** 浮窗里的主按钮（复活 / 再玩一次 / 重来）与次按钮（放弃）。 */
export const POPUP_PRIMARY: Rect = { x: 65, y: 420, w: 125, h: 48 };
export const POPUP_SECONDARY: Rect = { x: 200, y: 420, w: 125, h: 48 };
/** 只有一个按钮时居中。 */
export const POPUP_SINGLE: Rect = { x: 132, y: 420, w: 126, h: 48 };
