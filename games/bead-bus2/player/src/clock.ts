// 页面时钟：真实经过的时间换成规则的整数 tick（60 tps，D2-48）。帧长不进规则：同样的经过时间不论怎么切成帧，tick
// 数都一样，所以结局与帧率无关。毫秒取整再乘 tps，累加器始终是精确整数。单帧超过 MAX_FRAME_MS（切回前台）按
// MAX_FRAME_MS 计；切到后台时浏览器不再给帧，时钟不走，等于自动暂停。
import { TICKS_PER_SECOND } from "../../src/shared/index.ts";

export const MAX_FRAME_MS = 250;

export interface Clock {
  /** 还没换成 tick 的「毫秒 × tps」。 */
  acc: number;
}

export const newClock = (): Clock => ({ acc: 0 });

/** 时钟走一帧，返回现在要跑几个 tick。 */
export function advance(clock: Clock, frameMs: number, ticksPerSecond: number = TICKS_PER_SECOND): number {
  if (!Number.isFinite(frameMs) || frameMs < 0) throw new Error(`clock: bad frame length ${frameMs}`);
  clock.acc += Math.min(MAX_FRAME_MS, Math.round(frameMs)) * ticksPerSecond;
  const ticks = Math.floor(clock.acc / 1000);
  clock.acc -= ticks * 1000;
  return ticks;
}
