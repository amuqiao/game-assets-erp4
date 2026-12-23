// 机制的出题约束（B2-0002 §5，P2-12、P2-13）：生成必须满足、读取不查。判定只写这一份，加难评估的 `mechanisms`
// 硬约束、属性 `teach_ok` 与导出共用。全部判定都在获胜见证回放（5 个车位、归还即时）上做：
//   全部机制  开局位置 ≥ 2；第一次进入位置 0、1 之前全关已发出 ≥ 2 辆非双车的车（双车不计）
//   冰冻      封锁窗口 f − 到达队首时的已发数 ∈ [1, 3]；它后面还有车（到达时仍未解冻、出场时未解冻由窗口 ≥ 1 推出）
//   双车      两辆开局位置不同（相邻、一起发出、无环由读取器与结算核心保证）
//   隧道      遮罩最后一个盖住第二排的时刻（本列已发 p + T − 2 辆），画里至少两种颜色的珠子未锁完
//   神秘      开局不在队首（由「开局位置 ≥ 2」推出）
// 教学构成：只一种机制、只一个；冰冻教学车的颜色只有这一辆车；神秘教学到队首时，玩家没见过的车（它自己与各列位置
// ≥ 2 的车）全是它的颜色——每色座位之和等于该色珠子数（R1），这就是「按剩余珠子与已见过的车只有它的颜色还缺座」。
import { DOCKS } from "../core/limits.ts";
import type { Board } from "../core/rules/board.ts";
import { RuleCore } from "../core/rules/core.ts";
import { MECHANISM_KINDS, type MechanismKind, mechanismOf } from "../core/rules/mechanisms.ts";

/** 冰冻封锁窗口的范围（B2-0002 §5）。 */
export const FREEZE_WINDOW = { min: 1, max: 3 } as const;
/** 机制第一次进入位置 0、1 之前至少已发出的非双车车数。 */
export const WARMUP_CARS = 2;

/** 见证回放上每辆车的时刻（已发车数，双车计 2）。 */
interface Timeline {
  /** 第一次进入位置 0、1 时已发出的非双车车数。 */
  readonly warmup: number[][];
  /** 成为队首时的已发车数。 */
  readonly arrival: number[][];
  /** 隧道载车（按列）：最后一个被遮时刻未锁完的颜色数。 */
  readonly tunnelColors: (number | null)[];
  /** 神秘车（按列、开局序号）：成为队首时玩家没见过的车是否全是它的颜色。 */
  readonly deducible: boolean[][];
}

export interface MechanismJudgement {
  /** 不满足的出题约束（中文，含位置），空即全部满足。 */
  readonly issues: readonly string[];
  /** 各机制个数（双车按对）。 */
  readonly counts: { readonly [K in MechanismKind]: number };
  /** 教学构成（B2-0002 §5）。 */
  readonly teachOk: boolean;
}

/** 判一关的机制出题约束。`witness` 须是这一关的获胜见证（调用方已重放确认），不是即抛错。 */
export function judgeMechanisms(board: Board, witness: readonly number[]): MechanismJudgement {
  const columns = board.columns;
  const counts: Record<MechanismKind, number> = { freeze: 0, pair: 0, mystery: 0, tunnel: 0 };
  for (const column of columns)
    for (const car of column) {
      const kind = mechanismOf(car);
      if (kind !== null) counts[kind]++;
    }
  counts.pair /= 2;
  const total = MECHANISM_KINDS.reduce((n, k) => n + counts[k], 0);
  if (total === 0) return { issues: [], counts, teachOk: false };
  const line = replayTimeline(board, witness);
  const issues: string[] = [];
  columns.forEach((column, k) => {
    column.forEach((car, i) => {
      const kind = mechanismOf(car);
      if (kind === null) return;
      const at = `第 ${k + 1} 列第 ${i + 1} 辆的${NAMES[kind]}`;
      if (i < 2) issues.push(`${at}开局在前两排`);
      if (((line.warmup[k] as number[])[i] as number) < WARMUP_CARS)
        issues.push(
          `${at}露出前全关只发出 ${(line.warmup[k] as number[])[i]} 辆车（至少 ${WARMUP_CARS} 辆，双车不计）`,
        );
      if (kind === "freeze") {
        const window = (car.freeze as number) - ((line.arrival[k] as number[])[i] as number);
        if (window < FREEZE_WINDOW.min || window > FREEZE_WINDOW.max)
          issues.push(`${at}封锁窗口为 ${window}（须 ${FREEZE_WINDOW.min}–${FREEZE_WINDOW.max}）`);
        if (i === column.length - 1) issues.push(`${at}后面没有车`);
      } else if (kind === "pair") {
        const mate = board.pairIndex[k]?.[i] as number;
        if ((board.pairCol[k]?.[i] as number) > k && mate === i) issues.push(`${at}与另一辆开局位置相同（须错开）`);
      } else if (kind === "tunnel") {
        const colors = line.tunnelColors[k];
        if (colors === null || colors === undefined || colors < 2)
          issues.push(`${at}遮罩可见时只剩 ${colors ?? 0} 种颜色未锁完（至少 2 种）`);
      }
    });
  });
  const kinds = MECHANISM_KINDS.filter((k) => counts[k] > 0);
  let teachOk = kinds.length === 1 && total === 1;
  if (teachOk && kinds[0] === "freeze") {
    const cars = columns.flat();
    const frozen = cars.find((c) => c.freeze !== undefined);
    teachOk = frozen !== undefined && cars.filter((c) => c.color === frozen.color).length === 1;
  } else if (teachOk && kinds[0] === "mystery") {
    teachOk = columns.some((column, k) => column.some((car, i) => car.mystery === true && line.deducible[k]?.[i]));
  }
  return { issues, counts, teachOk };
}

const NAMES: { readonly [K in MechanismKind]: string } = {
  freeze: "冰冻",
  pair: "双车",
  mystery: "神秘车",
  tunnel: "隧道",
};

function replayTimeline(board: Board, witness: readonly number[]): Timeline {
  const core = new RuleCore(board, { docks: DOCKS });
  const K = board.columns.length;
  const lengths = board.columns.map((c) => c.length);
  const warmup = lengths.map((n) => new Array<number>(n).fill(-1));
  const arrival = lengths.map((n) => new Array<number>(n).fill(-1));
  const deducible = lengths.map((n) => new Array<boolean>(n).fill(false));
  const tunnelColors: (number | null)[] = board.tunnels.map(() => null);
  const geometry = board.geometry;
  let s = core.initial();
  let t = core.initial();
  let plain = 0;
  const observe = () => {
    const dispatched = core.dispatched(s, 0);
    for (let k = 0; k < K; k++) {
      const ptr = core.pointer(s, 0, k);
      const n = lengths[k] as number;
      for (let p = 0; p < 2 && ptr + p < n; p++) {
        const w = warmup[k] as number[];
        if (w[ptr + p] === -1) w[ptr + p] = plain;
      }
      if (ptr < n && (arrival[k] as number[])[ptr] === -1) {
        (arrival[k] as number[])[ptr] = dispatched;
        if ((board.carMystery[k] as Uint8Array)[ptr] === 1)
          (deducible[k] as boolean[])[ptr] = unseenAllOf(core, s, (board.carColor[k] as Uint8Array)[ptr] as number);
      }
      const tunnel = board.tunnels[k];
      if (tunnel !== null && tunnel !== undefined && ptr === tunnel.p + tunnel.t - 2) {
        let colors = 0;
        for (const beads of geometry.beadsByColor) if (beads.some((j) => core.beadUnlocked(s, 0, j))) colors++;
        tunnelColors[k] = colors;
      }
    }
  };
  observe();
  witness.forEach((col, step) => {
    const ptr = core.pointer(s, 0, col);
    const pairCar = ((board.pairCol[col] as Int8Array)[ptr] as number) >= 0;
    if (core.dispatchInto(s, 0, col, t, 0) < 0) throw new Error(`judgeMechanisms: witness step ${step} is refused`);
    if (!pairCar) plain++;
    [s, t] = [t, s];
    observe();
  });
  if (!core.isWin(s, 0)) throw new Error("judgeMechanisms: the witness does not win");
  return { warmup, arrival, tunnelColors, deducible };
}

/** 局面 s 上玩家没见过的车（各列位置 ≥ 2）与队首的这辆神秘车是否全是颜色 `color`。 */
function unseenAllOf(core: RuleCore, s: Uint8Array, color: number): boolean {
  for (let k = 0; k < core.columns; k++)
    for (let p = 2; p < core.remaining(s, 0, k); p++) if (core.queuedColor(s, 0, k, p) !== color) return false;
  return true;
}
