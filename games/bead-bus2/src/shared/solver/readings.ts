// 难度读数（B2-0007 §3、B2-0008 §2）。三个判档指标都在关卡自己的等待上限下算（核心的合法动作就是玩家此刻能点的）：
//   pRand    每步在合法动作中均匀随机的玩家的胜率；
//   pGreedy  每步选「本步锁定豆子最多」的动作（同分均匀随机）的玩家的胜率；
//   critical 沿首选获胜线（每步在可赢后继里取锁定最多、同分取列号小）有 ≥ 2 个合法动作且恰好 1 个可赢的决策点数。
//
// 两档：
//   quickReadings 便宜档：胜负判定与 pGreedy 共用一份节点预算（用尽整体记 BUDGET_EXHAUSTED，不给部分读数）；
//                 critical 精确；pGreedy 在贪心可达子图上精确；pRand 蒙特卡洛。
//   analyze       全枚举：遍历全部可达状态，逆拓扑序（后序）算每个状态的胜负、pRand、pGreedy 的精确值；
//                 状态数超过上限即中止（STATE_LIMIT）。
// minDocks：不加等待上限，车位数 D 从 5 往下逐个精确求解，最小的可解 D；任一 D 预算用完即整体未知。
import { DOCKS } from "../limits.ts";
import { Mulberry32 } from "../random.ts";
import type { Board } from "../rules/board.ts";
import { RuleCore } from "../rules/core.ts";
import { Arena } from "./arena.ts";
import { DEAD, outcomeTable, solve } from "./solve.ts";
import { StateTable } from "./table.ts";

export interface Readings {
  readonly pRand: number;
  readonly pGreedy: number;
  readonly critical: number;
}

export type QuickResult =
  | { readonly status: "SOLVED"; readonly readings: Readings; readonly nodes: number }
  | { readonly status: "UNSOLVABLE"; readonly nodes: number }
  | { readonly status: "BUDGET_EXHAUSTED"; readonly nodes: number };

export interface QuickOptions {
  /** 胜负判定与 pGreedy 共用的节点预算。 */
  readonly nodeBudget: number;
  /** 蒙特卡洛局数（爬山 64，终读 1 024）。 */
  readonly rollouts: number;
  /** 蒙特卡洛随机流的 32 位种子。 */
  readonly seed: number;
  /** 共用的胜负表（如刚做过的精确求解的表）。 */
  readonly table?: StateTable;
}

class Exhausted {}
const EXHAUSTED = new Exhausted();

export function quickReadings(core: RuleCore, options: QuickOptions): QuickResult {
  const table = options.table ?? outcomeTable(core);
  if (table.width !== core.width) throw new RangeError("outcome table width differs from the core's state width");
  const K = core.columns;
  const W = core.width;
  const root = core.initial();
  const levels = Arena.levelsFrom(core, root, 0);
  const arena = new Arena(core, levels);
  let nodes = 0;
  const spend = (): void => {
    if (nodes >= options.nodeBudget) throw EXHAUSTED;
    nodes++;
  };

  // 可赢判定：与 solve 同一张表、同一种记法。
  const can = (buf: Uint8Array, off: number, level: number): boolean => {
    if (core.isWin(buf, off)) return true;
    const id = table.find(buf, off);
    if (id >= 0) return table.int(id) !== DEAD;
    spend();
    const n = arena.expand(buf, off, level, true);
    const base = level * K;
    for (let i = 0; i < n; i++) {
      const col = arena.order[base + i] as number;
      if (can(arena.buf, arena.offset(level, col), level + 1)) {
        table.setInt(table.insert(buf, off), 1 + col);
        return true;
      }
    }
    table.setInt(table.insert(buf, off), DEAD);
    return false;
  };

  // 贪心玩家的精确胜率（只走每步锁定最多的后继）。
  const greedy = new StateTable(W);
  const pGreedyOf = (buf: Uint8Array, off: number, level: number): number => {
    if (core.isWin(buf, off)) return 1;
    const id = greedy.find(buf, off);
    if (id >= 0) return greedy.real(id);
    spend();
    const n = arena.expand(buf, off, level, true);
    const base = level * K;
    let value = 0;
    if (n > 0) {
      const top = arena.locks[base + (arena.order[base] as number)] as number;
      let ties = 0;
      for (let i = 0; i < n; i++) {
        const col = arena.order[base + i] as number;
        if ((arena.locks[base + col] as number) !== top) break;
        value += pGreedyOf(arena.buf, arena.offset(level, col), level + 1);
        ties++;
      }
      value /= ties;
    }
    greedy.setReal(greedy.insert(buf, off), value);
    return value;
  };

  try {
    if (!can(root, 0, 0)) return { status: "UNSOLVABLE", nodes };
    // 首选获胜线上的关键决策：后继放在独立的一层缓冲里，判定可赢时从第 0 层起递归。
    const line = new Arena(core, 1);
    let cur = root.slice();
    let critical = 0;
    while (!core.isWin(cur, 0)) {
      const n = line.expand(cur, 0, 0, false);
      let winners = 0;
      let pick = -1;
      for (let i = 0; i < n; i++) {
        const col = line.order[i] as number;
        if (!can(line.buf, line.offset(0, col), 0)) continue;
        winners++;
        if (pick < 0 || (line.locks[col] as number) > (line.locks[pick] as number)) pick = col;
      }
      if (pick < 0) throw new Error("quickReadings: a winnable position has no winning move");
      if (n >= 2 && winners === 1) critical++;
      cur = line.buf.slice(line.offset(0, pick), line.offset(0, pick) + W);
    }
    const pGreedy = pGreedyOf(root, 0, 0);
    const pRand = rollouts(core, root, options.rollouts, options.seed);
    return { status: "SOLVED", readings: { pRand, pGreedy, critical }, nodes };
  } catch (error) {
    if (error === EXHAUSTED) return { status: "BUDGET_EXHAUSTED", nodes };
    throw error;
  }
}

/** 随机玩家的蒙特卡洛胜率：每局从开局起每步在合法动作中均匀选一个，直到胜或无路可走。 */
export function rollouts(core: RuleCore, root: Uint8Array, games: number, seed: number): number {
  if (!Number.isSafeInteger(games) || games < 1) throw new RangeError(`games must be ≥ 1, got ${games}`);
  const W = core.width;
  const step = new Arena(core, 1);
  const cur = new Uint8Array(W);
  const rng = new Mulberry32(seed);
  let wins = 0;
  for (let g = 0; g < games; g++) {
    cur.set(root);
    for (;;) {
      if (core.isWin(cur, 0)) {
        wins++;
        break;
      }
      const n = step.expand(cur, 0, 0, false);
      if (n === 0) break;
      const col = step.order[rng.below(n)] as number;
      cur.set(step.buf.subarray(step.offset(0, col), step.offset(0, col) + W));
    }
  }
  return wins / games;
}

export type AnalyzeResult =
  | { readonly status: "COMPLETE"; readonly win: boolean; readonly readings: Readings | null; readonly states: number }
  | { readonly status: "STATE_LIMIT"; readonly states: number };

/** 全枚举：可达状态 ≤ `stateLimit` 时给出精确读数（不可解时读数为 null）。 */
export function analyze(core: RuleCore, options: { readonly stateLimit: number }): AnalyzeResult {
  const limit = options.stateLimit;
  const K = core.columns;
  const W = core.width;
  const root = core.initial();
  const arena = new Arena(core, Arena.levelsFrom(core, root, 0));
  const table = new StateTable(W, Math.min(limit, 1 << 16));
  const win = new Uint8Array(limit);
  const pRand = new Float64Array(limit);
  const pGreedy = new Float64Array(limit);

  const visit = (buf: Uint8Array, off: number, level: number): number => {
    const known = table.find(buf, off);
    if (known >= 0) return known;
    if (table.size >= limit) throw EXHAUSTED;
    const id = table.insert(buf, off);
    if (core.isWin(buf, off)) {
      win[id] = 1;
      pRand[id] = 1;
      pGreedy[id] = 1;
      return id;
    }
    const n = arena.expand(buf, off, level, true);
    if (n === 0) return id;
    const base = level * K;
    const top = arena.locks[base + (arena.order[base] as number)] as number;
    let anyWin = 0;
    let sumRand = 0;
    let sumGreedy = 0;
    let ties = 0;
    for (let i = 0; i < n; i++) {
      const col = arena.order[base + i] as number;
      const child = visit(arena.buf, arena.offset(level, col), level + 1);
      anyWin |= win[child] as number;
      sumRand += pRand[child] as number;
      if ((arena.locks[base + col] as number) === top) {
        sumGreedy += pGreedy[child] as number;
        ties++;
      }
    }
    win[id] = anyWin;
    pRand[id] = sumRand / n;
    pGreedy[id] = sumGreedy / ties;
    return id;
  };

  let rootId: number;
  try {
    rootId = visit(root, 0, 0);
  } catch (error) {
    if (error === EXHAUSTED) return { status: "STATE_LIMIT", states: table.size };
    throw error;
  }
  if (win[rootId] !== 1) return { status: "COMPLETE", win: false, readings: null, states: table.size };
  const line = new Arena(core, 1);
  let cur = root.slice();
  let critical = 0;
  while (!core.isWin(cur, 0)) {
    const n = line.expand(cur, 0, 0, false);
    let winners = 0;
    let pick = -1;
    for (let i = 0; i < n; i++) {
      const col = line.order[i] as number;
      if (win[table.find(line.buf, line.offset(0, col))] !== 1) continue;
      winners++;
      if (pick < 0 || (line.locks[col] as number) > (line.locks[pick] as number)) pick = col;
    }
    if (n >= 2 && winners === 1) critical++;
    cur = line.buf.slice(line.offset(0, pick), line.offset(0, pick) + W);
  }
  return {
    status: "COMPLETE",
    win: true,
    readings: { pRand: pRand[rootId] as number, pGreedy: pGreedy[rootId] as number, critical },
    states: table.size,
  };
}

export type MinDocksResult =
  | { readonly status: "KNOWN"; readonly minDocks: number }
  | { readonly status: "UNSOLVABLE" }
  | { readonly status: "BUDGET_EXHAUSTED"; readonly docks: number };

/** 不加等待上限还能赢的最少车位：D 从 5 往下逐个求解（可解性对 D 单调，遇到无解即停）。 */
export function minDocks(board: Board, options: { readonly nodeBudget: number }): MinDocksResult {
  let best = 0;
  for (let docks = DOCKS; docks >= 1; docks--) {
    const r = solve(new RuleCore(board, { docks, waitCapacity: docks }), { nodeBudget: options.nodeBudget });
    if (r.status === "BUDGET_EXHAUSTED") return { status: "BUDGET_EXHAUSTED", docks };
    if (r.status === "UNSOLVABLE") break;
    best = docks;
  }
  return best === 0 ? { status: "UNSOLVABLE" } : { status: "KNOWN", minDocks: best };
}
