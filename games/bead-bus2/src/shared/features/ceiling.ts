// 难度上限估计（B2-0006 §4）：
//   occluded_cars  Σ 遮挡度 > 0 的颜色按 Smax 拆出的车数；
//   ceiling_dock   对抗模拟：按 Smax 拆车，车位不限，每步发「此刻能接的珠子最少（同数取最深层，再按颜色序号）」的
//                  颜色的车（同色先发座位多的），记录车到达车位时车位上的车数最大值 M（= 发车前等待车 + 1），取
//                  min(5, M)。单列时发车顺序可被完全强制，此时车位压力就是这个顺序上的最大需求；多列只会更低，所以
//                  是偏乐观的估计（不是证明的上限）。
//   trap_potential 依赖环数 + 遮挡度 > 0 的颜色数（只作排序参考）。
import { DOCKS } from "../core/limits.ts";
import type { CarSpec, Geometry } from "../core/rules/board.ts";
import { colorCore, dispatchProbe } from "./color-core.ts";
import type { StaticPeel } from "./peel.ts";

/** `ceiling_dock` 的对抗模拟；`fleet` 是按 Smax 拆出的车队。 */
export function ceilingDock(geometry: Geometry, fleet: readonly CarSpec[], peel: StaticPeel): number {
  const docks = Math.min(255, Math.max(1, fleet.length));
  const { core, queues } = colorCore(geometry, fleet, docks, (a, b) => b.seats - a.seats);
  let s = core.initial();
  const probe = new Uint8Array(core.width);
  let best: Uint8Array | null = null;
  let peak = 0;
  for (let step = 0; step < fleet.length; step++) {
    let pick = -1;
    let pickLocks = 0;
    for (let c = 0; c < queues.length; c++) {
      if (core.remaining(s, 0, c) === 0) continue;
      const { locks } = dispatchProbe(core, s, c, probe);
      if (locks < 0) throw new Error("ceilingDock: a dispatch was refused with unlimited docks");
      const deeper = (peel.colors[c]?.deepest ?? 0) > (peel.colors[pick]?.deepest ?? 0);
      if (pick < 0 || locks < pickLocks || (locks === pickLocks && deeper)) {
        pick = c;
        pickLocks = locks;
        best = probe.slice();
      }
    }
    if (pick < 0 || best === null) throw new Error("ceilingDock: cars remain but no colour can be dispatched");
    peak = Math.max(peak, core.waitingCount(s, 0) + 1);
    s = best;
  }
  return Math.min(DOCKS, peak);
}
