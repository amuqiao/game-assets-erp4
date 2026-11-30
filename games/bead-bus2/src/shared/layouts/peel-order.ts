// 动态剥层排序（B2-0007 §2.1 ①）：用「一色一列」的结算核心逐车模拟（5 车位），每步对每种还有车的颜色试发一辆
// （同色先发座位少的），记「立即坐满并离开？」「新露出的别色珠子数」「锁定珠子数」，取键最大者：
//   (立即坐满, 新露出别色珠子数, 锁定数, −静态最浅层, −颜色序号)
// 键里含颜色序号，所以同分不会出现，种子只影响分列（`peel_round_robin`、`peel_cluster`）；`peel_seeded` 在「锁定数
// > 0」的候选里按键取前 2 名、由种子挑一个（扰动只在能接客的车里，保住 base_blind = 0）。
// 每步选中的车都锁得到珠子（总有一种未锁完的颜色走得出去，它的车还在队里），所以 S 第 i 步可接客。

import { colorCore, dispatchProbe } from "../features/color-core.ts";
import type { Grid } from "../features/index.ts";
import { staticPeel } from "../features/peel.ts";
import type { SplitMix64 } from "../random.ts";
import { type CarSpec, Geometry } from "../rules/board.ts";

export type PeelOrder = { readonly order: CarSpec[] } | { readonly fail: string };

interface Option {
  readonly color: number;
  readonly full: number;
  readonly exposed: number;
  readonly locks: number;
  readonly shallowest: number;
}

/** a 的键是否大于 b（键见文件头）。 */
const better = (a: Option, b: Option): boolean =>
  a.full !== b.full
    ? a.full > b.full
    : a.exposed !== b.exposed
      ? a.exposed > b.exposed
      : a.locks !== b.locks
        ? a.locks > b.locks
        : a.shallowest !== b.shallowest
          ? a.shallowest < b.shallowest
          : a.color < b.color;

/** 发车顺序 S；`seeded` 给出时按 `peel_seeded` 扰动。 */
export function peelOrder(grid: Grid, fleet: readonly CarSpec[], docks: number, seeded?: SplitMix64): PeelOrder {
  const geometry = new Geometry(grid.width, grid.height, grid.rows);
  const peel = staticPeel(geometry);
  const { core, queues } = colorCore(geometry, fleet, docks);
  const colorOf = geometry.cellColor;
  const before = new Uint8Array(geometry.cells);
  const after = new Uint8Array(geometry.cells);
  const probe = new Uint8Array(core.width);
  let s = core.initial();
  const order: CarSpec[] = [];
  for (let step = 0; step < fleet.length; step++) {
    core.reachableCells(s, 0, before);
    const options: { option: Option; state: Uint8Array }[] = [];
    for (let c = 0; c < queues.length; c++) {
      const ptr = core.pointer(s, 0, c);
      const queue = queues[c] as readonly CarSpec[];
      if (ptr >= queue.length) continue;
      const { locks, own } = dispatchProbe(core, s, c, probe);
      if (locks < 0) continue;
      core.reachableCells(probe, 0, after);
      let exposed = 0;
      for (let cell = 0; cell < geometry.cells; cell++)
        if (after[cell] === 1 && before[cell] === 0 && (colorOf[cell] as number) !== c) exposed++;
      options.push({
        option: {
          color: c,
          full: own === (queue[ptr] as CarSpec).seats ? 1 : 0,
          exposed,
          locks,
          shallowest: (peel.colors[c] as { shallowest: number }).shallowest,
        },
        state: probe.slice(),
      });
    }
    if (options.length === 0)
      return { fail: `第 ${step + 1} 步：${docks} 个车位都停着未坐满的车（等待 ${core.waitingCount(s, 0)} 辆）` };
    options.sort((a, b) => (better(a.option, b.option) ? -1 : better(b.option, a.option) ? 1 : 0));
    let chosen = options[0] as { option: Option; state: Uint8Array };
    if (seeded !== undefined) {
      const live = options.filter((o) => o.option.locks > 0);
      if (live.length >= 2) chosen = live[seeded.below(2)] as { option: Option; state: Uint8Array };
    }
    const c = chosen.option.color;
    order.push((queues[c] as readonly CarSpec[])[core.pointer(s, 0, c)] as CarSpec);
    s = chosen.state;
  }
  return { order };
}

/** 按每辆车所在列，把 S 拆成各列（列内保持 S 的次序）并给出见证（S 对应的列号序列）。 */
export function distribute(
  order: readonly CarSpec[],
  assignment: readonly number[],
  columns: number,
): {
  columns: CarSpec[][];
  witness: number[];
} {
  const out: CarSpec[][] = Array.from({ length: columns }, () => []);
  order.forEach((car, i) => {
    (out[assignment[i] as number] as CarSpec[]).push(car);
  });
  return { columns: out, witness: [...assignment] };
}
