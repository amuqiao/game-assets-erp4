// 从动画槽记录（`Fx`）读出「此刻的装饰量」：拒绝抖动、数字牌弹跳、揭晓进度、开关门、满载对勾弹出、道具抖动、链子亮度、
// 裂纹档位。形象无关——学习版与二创读同一套量，各自决定怎么画。
import type { Theme } from "../../../src/shared/index.ts";
import type { Fx } from "../learn/fx.ts";

/** 车身的变换：缩放、旋转、位移（参考像素）。 */
export interface Tf {
  s: number;
  rot: number;
  dx: number;
  dy: number;
}
export const IDENTITY: Tf = { s: 1, rot: 0, dx: 0, dy: 0 };

/** 拒绝抖动（`car.reject`）：放大缩小若干次 + 横向抖。 */
export function rejectTf(fx: Fx, theme: Theme, id: string): Tf {
  const t = fx.t("car.reject", id);
  if (t === null || t >= 1) return IDENTITY;
  const pulses = theme.slots["car.reject"].params.pulses as number;
  const osc = Math.sin(2 * Math.PI * pulses * t);
  return { s: 1 + 0.07 * Math.abs(osc) * (1 - t), rot: 0, dx: osc * 3.5 * (1 - t), dy: 0 };
}

/** 数字牌弹一下的缩放（`badge.bump`）。 */
export function bump(fx: Fx, target: string): number {
  const e = fx.e("badge.bump", target);
  return e === null || e >= 1 ? 1 : 1.5 - 0.5 * e;
}

/** 揭晓的进度（`reveal`）：null 是没有揭晓演出。 */
export function revealT(fx: Fx, id: string): number | null {
  const e = fx.e("reveal", id);
  return e === null ? null : Math.min(1, e);
}

/** 门开的程度 0..1：到站开门，满载前 `leadTicks` 起关门（`car.doors`）。 */
export function doorOpen(fx: Fx, id: string): number {
  const rec = fx.get("car.doors", id);
  const e = fx.e("car.doors", id);
  if (rec === undefined) return 0;
  if (e === null) return rec.state === "close" ? 1 : 0;
  return rec.state === "open" ? e : 1 - e;
}

/** 满载对勾的弹出缩放（back-out）；没到弹出时刻为 null。 */
export function popScale(fx: Fx, theme: Theme, id: string): number | null {
  const rec = fx.get("car.full", id);
  if (rec === undefined || fx.now < rec.start) return null;
  const pop = theme.slots["car.full"].params.popTicks as number;
  const t = Math.min(1, (fx.now - rec.start) / pop);
  return 1 + 2.70158 * (t - 1) ** 3 + 1.70158 * (t - 1) ** 2;
}

/** 横向抖动量（参考像素）：道具按钮 / 第六车位的 `tool.deny`。 */
export function shake(fx: Fx, target: string): number {
  const t = fx.t("tool.deny", target);
  return t === null || t >= 1 ? 0 : Math.sin(4 * Math.PI * t) * 4 * (1 - t);
}

/** 双车链子的亮度 0..1（`pair.link`）：lit 渐亮、dim 渐灭。 */
export function pairAmount(fx: Fx, key: string): number {
  const rec = fx.get("pair.link", key);
  const e = fx.e("pair.link", key);
  const amount = rec === undefined ? 0 : e === null ? (rec.state === "lit" ? 0 : 1) : rec.state === "lit" ? e : 1 - e;
  return Math.min(1, Math.max(0, amount));
}

/** 冰冻裂纹的档位（`freeze.crack`）：按剩余比例分 `levels` 档。 */
export function crackLevel(theme: Theme, total: number, left: number): number {
  const levels = theme.slots["freeze.crack"].params.levels as number;
  return total === 0 ? 0 : Math.min(levels, Math.ceil((levels * (total - left)) / total));
}
