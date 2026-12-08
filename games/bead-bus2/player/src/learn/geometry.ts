// 学习版界面部件的几何（参考像素）。舞台几何（画作、车位、列、道具栏的点击区）读注入的 `StageLayout`；这里只补布局里
// 没有的界面：顶栏的「重新开始」、道具栏按钮的可见部分、取消条、弹窗。
import { contains, type Rect, type StageLayout } from "../../../src/shared/index.ts";

/** 顶栏右侧的「重新开始」。 */
export const restartButton = (layout: StageLayout): Rect => ({
  x: layout.hud.x + layout.hud.w - 84,
  y: layout.hud.y + 4,
  w: 84,
  h: layout.hud.h - 8,
});

/**
 * 道具按钮的可见部分：点击区是版面里整块道具栏（`layout.tools`），可见的按钮向下收一截，第三排队列（位置 2，
 * 平时画成剪影）因此在按钮上沿露出一小条车顶（B2-0018 §10 #14）。
 */
export const toolButton = (layout: StageLayout, i: number): Rect => {
  const r = layout.tools[i] as Rect;
  return { x: r.x, y: r.y + 30, w: r.w, h: r.h - 38 };
};

/** 任选模式的取消条（占道具栏的位置）。 */
export const cancelBar = (layout: StageLayout): Rect => {
  const first = layout.tools[0] as Rect;
  const last = layout.tools[layout.tools.length - 1] as Rect;
  return { x: first.x, y: first.y + 26, w: last.x + last.w - first.x, h: 44 };
};

export const POPUP: Rect = { x: 45, y: 262, w: 300, h: 240 };
export const POPUP_PRIMARY: Rect = { x: 65, y: 434, w: 125, h: 48 };
export const POPUP_SECONDARY: Rect = { x: 200, y: 434, w: 125, h: 48 };
export const POPUP_SINGLE: Rect = { x: 132, y: 434, w: 126, h: 48 };

/** 弹窗里按钮的命中区：复活的主 / 次按钮、失败的单按钮、通关演出之后的单按钮。 */
export interface PopupRects {
  readonly primary: Rect;
  readonly secondary: Rect;
  readonly single: Rect;
  readonly win: Rect;
}

export const LEARN_POPUPS: PopupRects = {
  primary: POPUP_PRIMARY,
  secondary: POPUP_SECONDARY,
  single: POPUP_SINGLE,
  win: POPUP_SINGLE,
};

export { contains };
