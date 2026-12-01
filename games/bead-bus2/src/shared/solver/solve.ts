// 精确求解（B2-0009 §2）：深度优先 + 精确转置表 + 进度排序，结果三态。车位数 D 是核心的参数（`coreFor`），
// 见证与难度口径用 5，车位压力逐个 D 求解（B2-0009 §1）。
//
//   visit(s): 胜 → WIN；表里有 → 表里的结论；节点数用完 → 预算用完；
//             合法动作按「本步锁定的豆子数」降序、列号升序逐个试：后继赢则记 WIN（连同走哪一列）并返回；
//             后继预算用完则立即返回（不把未证完的局面写成死局）；全部证完记 DEAD。
//
// 表里的值：DEAD = 0，WIN = 1 + 列号（获胜线的下一步）。状态图是 DAG、深度恒为车数，结论永久有效，所以同一关、
// 同一核心配置的多次求解与便宜档读数可以共用一张表；碰到表里的 WIN 时沿表里记的列号接出见证。
import { DOCKS } from "../limits.ts";
import type { Board } from "../rules/board.ts";
import { RuleCore } from "../rules/core.ts";
import { Arena } from "./arena.ts";
import { StateTable } from "./table.ts";

export const DEAD = 0;

export type SolveStatus = "SOLVED" | "UNSOLVABLE" | "BUDGET_EXHAUSTED";

export type SolveResult =
  | { readonly status: "SOLVED"; readonly witness: readonly number[]; readonly nodes: number }
  | { readonly status: "UNSOLVABLE"; readonly nodes: number }
  | { readonly status: "BUDGET_EXHAUSTED"; readonly nodes: number };

export interface SolveOptions {
  /** 最多展开的节点数。 */
  readonly nodeBudget: number;
  /** 共用的胜负表（同一个核心配置）；不给就新建。 */
  readonly table?: StateTable;
  /** 起始局面（默认开局）；见证从这里接着走。 */
  readonly start?: Uint8Array;
}

/** D 个车位的结算核心（求解器的唯一参数，B2-0009 §2）。 */
export const coreFor = (board: Board, docks: number = DOCKS): RuleCore => new RuleCore(board, { docks });

/** 新的胜负表（与 `core` 的状态宽度一致）。 */
export const outcomeTable = (core: RuleCore): StateTable => new StateTable(core.width);

export function solve(core: RuleCore, options: SolveOptions): SolveResult {
  const table = options.table ?? outcomeTable(core);
  if (table.width !== core.width) throw new RangeError("outcome table width differs from the core's state width");
  const root = options.start ?? core.initial();
  const arena = new Arena(core, Arena.levelsFrom(core, root, 0));
  const budget = options.nodeBudget;
  const path: number[] = [];
  let nodes = 0;
  let exhausted = false;

  const visit = (buf: Uint8Array, off: number, level: number): boolean => {
    if (core.isWin(buf, off)) return true;
    // 车位都停着未坐满的车：没有合法发车，又不是胜局 → 死局，不必展开、不记表、不计节点。
    if (core.waitingCount(buf, off) >= core.docks) return false;
    const id = table.find(buf, off);
    if (id >= 0) {
      if (table.int(id) === DEAD) return false;
      followLine(core, table, buf, off, path);
      return true;
    }
    if (nodes >= budget) {
      exhausted = true;
      return false;
    }
    nodes++;
    const n = arena.expand(buf, off, level, true);
    const base = level * core.columns;
    for (let i = 0; i < n; i++) {
      const col = arena.order[base + i] as number;
      path.push(col);
      if (visit(arena.buf, arena.offset(level, col), level + 1)) {
        table.setInt(table.insert(buf, off), 1 + col);
        return true;
      }
      path.pop();
      if (exhausted) return false;
    }
    table.setInt(table.insert(buf, off), DEAD);
    return false;
  };

  if (visit(root, 0, 0)) return { status: "SOLVED", witness: path, nodes };
  return exhausted ? { status: "BUDGET_EXHAUSTED", nodes } : { status: "UNSOLVABLE", nodes };
}

/** 从表里记为 WIN 的局面沿记下的列号走到胜局，把列号接到 `path`。 */
function followLine(core: RuleCore, table: StateTable, buf: Uint8Array, off: number, path: number[]): void {
  let s: Uint8Array = buf.slice(off, off + core.width);
  while (!core.isWin(s, 0)) {
    const id = table.find(s, 0);
    const v = id < 0 ? DEAD : table.int(id);
    if (v === DEAD) throw new Error("outcome table: a WIN line leads to a position that is not WIN");
    const next = core.dispatch(s, v - 1);
    if (next === null) throw new Error("outcome table: the recorded winning move is illegal");
    path.push(v - 1);
    s = next;
  }
}

export interface Replay {
  readonly won: boolean;
  /** 被拒绝的步（0 起）；全部被接受为 -1。 */
  readonly refusedAt: number;
  /** 每一步之后的等待车数的最大值。 */
  readonly peakWaiting: number;
}

/** 按核心规则（归还即时）重放一串列号。 */
export function replay(core: RuleCore, moves: readonly number[]): Replay {
  let s = core.initial();
  let peak = 0;
  for (let i = 0; i < moves.length; i++) {
    const col = moves[i] as number;
    const next = col >= 0 && col < core.columns ? core.dispatch(s, col) : null;
    if (next === null) return { won: false, refusedAt: i, peakWaiting: peak };
    s = next;
    peak = Math.max(peak, core.waitingCount(s, 0));
  }
  return { won: core.isWin(s, 0), refusedAt: -1, peakWaiting: peak };
}

/**
 * 见证复核（B2-0009 §4）：先按 5 个车位重放候选见证（毫秒级），赢即解出；否则精确求解（预算 `nodeBudget`）。
 * 预算用完从不当作可解或无解。
 */
export function verify(board: Board, witness: readonly number[], nodeBudget: number): SolveResult {
  const core = coreFor(board);
  if (replay(core, witness).won) return { status: "SOLVED", witness: [...witness], nodes: 0 };
  return solve(core, { nodeBudget });
}
