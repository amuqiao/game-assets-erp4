// 二创的弹窗几何（参考像素）。便签（复活、失败）与学习版同一块位置；通关时画作要留在屏幕上（装框展示），所以「再做一幅」
// 放在框下方、车位那一带（这时车位与车队已经空了）。命中区读这份，场景与画家共用。
import type { Rect } from "../../../src/shared/index.ts";
import { POPUP, POPUP_PRIMARY, POPUP_SECONDARY, POPUP_SINGLE, type PopupRects } from "../learn/geometry.ts";

export const WORKSHOP_POPUPS: PopupRects & { readonly panel: Rect } = {
  panel: POPUP,
  primary: POPUP_PRIMARY,
  secondary: POPUP_SECONDARY,
  single: POPUP_SINGLE,
  win: { x: 132, y: 600, w: 126, h: 48 },
};
