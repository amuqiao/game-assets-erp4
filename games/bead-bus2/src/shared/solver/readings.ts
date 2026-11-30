// 难度读数（B2-0008 §1–§4、B2-0009 §3）。全部按 5 个车位、不用道具（D3-62）；未知就是未知（null），不给部分值。
//
// 公共定义——首选获胜线：从开局起，每步在「仍可赢」的合法发车里取本步锁定珠子最多者（同分取列号小）直到胜利；
// 决策点：首选线上合法发车 ≥ 2 的局面。
//   dock_pressure  不用道具时能赢的最少车位数 D ∈ 1..5：从 D = 1 往上逐个求解，第一个可解的 D；
//                  任一 D 预算用完且尚未找到可解 → 未知。已知见证在 D 下重放获胜即判可解（免搜索）。
//   critical       决策点中恰好 1 个合法发车仍可赢的个数（全知，D = 5 的胜负表）。
//   safe_share     决策点上「可赢数 ÷ 合法数」之和 ÷ 决策点数；没有决策点记 1。
//   decisions      决策点数。
//   blind_steps    首选线上「前两排（各列位置 0、1）没有颜色已知且此刻有可走出的同色珠子的车」的步数（玩家可见）。
//   base_blind     同一判据沿给定发车顺序（基础关的 S、或当前见证）计数（`blindAlong`）。
//   traps          决策点上的必输发车中，沿可见贪心（锁定最多、同分列号小）再走 ≥ 2 步才卡住的个数。
//   p_greedy       每步在锁定最多的发车里均匀随机的玩家的精确胜率（贪心可达子图）。
//   p_rand         每步在合法发车里均匀随机：全枚举（状态 ≤ 上限）给精确值，否则蒙特卡洛。
// P1 没有机制，「颜色已知」对全部车成立；机制的可见口径（神秘、被盖隧道算未知）随 P2 进 `visibleColor`。
//
// 两档（B2-0008 §4）：快档 = 车位压力、关键步数、安全占比（每次子求解 2 万节点，共用胜负表）；精测 = 快档 + 盲发、
// 陷阱、可见贪心、随机胜率（每次子求解 20 万节点）。每次子求解单独计预算（「每次求解 N 万」）。
import { DOCKS, NODE_BUDGET, ROLLOUTS, STATE_LIMIT } from "../limits.ts";
import { Mulberry32 } from "../random.ts";
import type { Board } from "../rules/board.ts";
import type { RuleCore } from "../rules/core.ts";
import { Arena } from "./arena.ts";
import { coreFor, DEAD, outcomeTable, replay, solve } from "./solve.ts";
import { StateTable } from "./table.ts";

/** 结构读数（规格只用这三项加决策点数）。 */
export interface StructuralReadings {
  readonly dockPressure: number | null;
  readonly safeShare: number | null;
  readonly critical: number | null;
  readonly decisions: number | null;
}

/** 精测读数：结构 + 只记录的信息读数。 */
export interface PreciseReadings extends StructuralReadings {
  readonly blindSteps: number | null;
  readonly traps: number | null;
  readonly pGreedy: number | null;
  readonly pRand: number | null;
  /** 随机胜率来自全枚举（精确）还是蒙特卡洛。 */
  readonly pRandExact: boolean;
  /** 全枚举时的可达状态数，超过上限为 null。 */
  readonly states: number | null;
}

export type ReadingsResult<R> =
  | { readonly status: "SOLVED"; readonly readings: R; readonly exact: boolean; readonly nodes: number }
  | { readonly status: "UNSOLVABLE"; readonly nodes: number }
  | { readonly status: "BUDGET_EXHAUSTED"; readonly nodes: number };

export interface QuickOptions {
  /** 每次子求解的节点预算（默认快档 2 万）。 */
  readonly nodeBudget?: number;
  /** 已知的获胜见证（5 车位）：判可解与各 D 的重放都先用它。 */
  readonly witness?: readonly number[];
}

export interface PreciseOptions extends QuickOptions {
  /** 全枚举的状态上限（默认 20 万）。 */
  readonly stateLimit?: number;
  /** 蒙特卡洛局数（默认 1 024）。 */
  readonly rollouts?: number;
  /** 蒙特卡洛的 32 位种子。 */
  readonly seed: number;
}

/** 快档：车位压力、关键步数、安全占比、决策点数（B2-0008 §4）。 */
export function quickReadings(board: Board, options: QuickOptions = {}): ReadingsResult<StructuralReadings> {
  const budget = options.nodeBudget ?? NODE_BUDGET.quick;
  const line = structural(board, budget, options.witness);
  if (line.status !== "SOLVED") return line;
  const { readings, nodes } = line;
  return { status: "SOLVED", readings, exact: allKnown(readings), nodes };
}

/** 精测：快档全部 + 盲发、陷阱、可见贪心、随机胜率（B2-0008 §4）。 */
export function preciseReadings(board: Board, options: PreciseOptions): ReadingsResult<PreciseReadings> {
  const budget = options.nodeBudget ?? NODE_BUDGET.precise;
  const line = structural(board, budget, options.witness, true);
  if (line.status !== "SOLVED") return line;
  const core = line.core;
  const greedy = greedyWin(core, budget);
  const full = analyze(core, { stateLimit: options.stateLimit ?? STATE_LIMIT });
  let pRand: number;
  let pRandExact: boolean;
  let states: number | null;
  if (full.status === "COMPLETE") {
    if (!full.win) throw new Error("preciseReadings: full analysis says the level is unwinnable");
    pRand = full.pRand;
    pRandExact = true;
    states = full.states;
  } else {
    pRand = rollouts(core, core.initial(), options.rollouts ?? ROLLOUTS, options.seed);
    pRandExact = false;
    states = null;
  }
  const readings: PreciseReadings = {
    ...line.readings,
    blindSteps: line.blindSteps,
    traps: line.traps,
    pGreedy: greedy.status === "KNOWN" ? greedy.value : null,
    pRand,
    pRandExact,
    states,
  };
  return {
    status: "SOLVED",
    readings,
    exact: allKnown(readings) && pRandExact,
    nodes: line.nodes + greedy.nodes,
  };
}

const allKnown = (r: object): boolean => Object.values(r).every((v) => v !== null);

// ---- 车位压力 ---------------------------------------------------------------------------------------------------

export type DockPressureResult =
  | { readonly status: "KNOWN"; readonly docks: number; readonly nodes: number }
  | { readonly status: "UNSOLVABLE"; readonly nodes: number }
  | { readonly status: "BUDGET_EXHAUSTED"; readonly docks: number; readonly nodes: number };

/**
 * 车位压力（B2-0008 §1）：D = 1..5 依次判可解，第一个可解的 D；任一 D 预算用完且尚未找到可解 → 未知（`docks` 为
 * 用完的那个 D）。可解性对 D 单调，D 小时状态少、证无解便宜。
 */
export function dockPressure(board: Board, nodeBudget: number, witness?: readonly number[]): DockPressureResult {
  let nodes = 0;
  for (let docks = 1; docks <= DOCKS; docks++) {
    const core = coreFor(board, docks);
    if (witness !== undefined && replay(core, witness).won) return { status: "KNOWN", docks, nodes };
    const r = solve(core, { nodeBudget });
    nodes += r.nodes;
    if (r.status === "SOLVED") return { status: "KNOWN", docks, nodes };
    if (r.status === "BUDGET_EXHAUSTED") return { status: "BUDGET_EXHAUSTED", docks, nodes };
  }
  return { status: "UNSOLVABLE", nodes };
}

// ---- 首选获胜线上的结构读数 -----------------------------------------------------------------------------------

type Line =
  | {
      readonly status: "SOLVED";
      readonly readings: StructuralReadings;
      readonly blindSteps: number | null;
      readonly traps: number | null;
      readonly core: RuleCore;
      readonly nodes: number;
    }
  | { readonly status: "UNSOLVABLE"; readonly nodes: number }
  | { readonly status: "BUDGET_EXHAUSTED"; readonly nodes: number };

/** 按单次预算证胜负的证明器：同一张胜负表（D = 5）在多次子求解之间共用。 */
class Prover {
  readonly core: RuleCore;
  readonly budget: number;
  readonly table: StateTable;
  nodes = 0;
  private readonly arena: Arena;
  private left = 0;
  private exhausted = false;

  constructor(core: RuleCore, budget: number) {
    this.core = core;
    this.budget = budget;
    this.table = outcomeTable(core);
    this.arena = new Arena(core, Arena.levelsFrom(core, core.initial(), 0));
  }

  /** 局面能否赢：true / false；这次子求解预算用完为 null。 */
  prove(buf: Uint8Array, off: number): boolean | null {
    this.left = this.budget;
    this.exhausted = false;
    const r = this.visit(buf, off, 0);
    return this.exhausted ? null : r;
  }

  private visit(buf: Uint8Array, off: number, level: number): boolean {
    const { core, table, arena } = this;
    if (core.isWin(buf, off)) return true;
    if (core.waitingCount(buf, off) >= core.docks) return false;
    const id = table.find(buf, off);
    if (id >= 0) return table.int(id) !== DEAD;
    if (this.left <= 0) {
      this.exhausted = true;
      return false;
    }
    this.left--;
    this.nodes++;
    const n = arena.expand(buf, off, level, true);
    const base = level * core.columns;
    for (let i = 0; i < n; i++) {
      const col = arena.order[base + i] as number;
      if (this.visit(arena.buf, arena.offset(level, col), level + 1)) {
        table.setInt(table.insert(buf, off), 1 + col);
        return true;
      }
      if (this.exhausted) return false;
    }
    table.setInt(table.insert(buf, off), DEAD);
    return false;
  }
}

function structural(board: Board, budget: number, witness: readonly number[] | undefined, precise = false): Line {
  const core = coreFor(board);
  const prover = new Prover(core, budget);
  const root = core.initial();
  const known = witness !== undefined && replay(core, witness).won;
  if (!known) {
    const r = prover.prove(root, 0);
    if (r === null) return { status: "BUDGET_EXHAUSTED", nodes: prover.nodes };
    if (!r) return { status: "UNSOLVABLE", nodes: prover.nodes };
  }
  const docks = dockPressure(board, budget, witness);
  if (docks.status === "UNSOLVABLE") throw new Error("dock pressure: the level is unwinnable with 5 docks");
  const dockPressureValue = docks.status === "KNOWN" ? docks.docks : null;

  const K = core.columns;
  const W = core.width;
  const step = new Arena(core, 1);
  let cur = root.slice();
  let decisions = 0;
  let critical = 0;
  let safeSum = 0;
  let blind = 0;
  let traps = 0;
  let known2 = true;
  let trapsKnown = true;
  const moves: number[] = [];
  const wins: (boolean | null)[] = Array<boolean | null>(K).fill(null);
  while (!core.isWin(cur, 0)) {
    if (precise && isBlind(core, cur)) blind++;
    const n = step.expand(cur, 0, 0, false);
    let winners = 0;
    let pick = -1;
    let unknown = false;
    wins.fill(null);
    for (let i = 0; i < n; i++) {
      const col = step.order[i] as number;
      const r = prover.prove(step.buf, step.offset(0, col));
      wins[col] = r;
      if (r === null) {
        unknown = true;
        continue;
      }
      if (!r) continue;
      winners++;
      if (pick < 0 || (step.locks[col] as number) > (step.locks[pick] as number)) pick = col;
    }
    if (unknown) {
      // 这一层有分支说不清：关键步数、安全占比、决策点数都未知。快档到此为止；精测仍沿已证可赢的分支走完给盲发计数。
      known2 = false;
      trapsKnown = false;
      if (pick < 0 || !precise) break;
    } else {
      if (pick < 0) throw new Error("readings: a winnable position has no winning move");
      if (n >= 2) {
        decisions++;
        safeSum += winners / n;
        if (winners === 1) critical++;
        if (precise)
          for (let i = 0; i < n; i++) {
            const col = step.order[i] as number;
            if (
              wins[col] === false &&
              greedyStepsUntilStuck(core, step.buf.slice(step.offset(0, col), step.offset(0, col) + W)) >= 2
            )
              traps++;
          }
      }
    }
    moves.push(pick);
    cur = step.buf.slice(step.offset(0, pick), step.offset(0, pick) + W);
  }
  const lineComplete = core.isWin(cur, 0);
  const readings: StructuralReadings = {
    dockPressure: dockPressureValue,
    safeShare: known2 ? (decisions === 0 ? 1 : safeSum / decisions) : null,
    critical: known2 ? critical : null,
    decisions: known2 ? decisions : null,
  };
  return {
    status: "SOLVED",
    readings,
    blindSteps: precise && lineComplete ? blind : null,
    traps: precise && trapsKnown ? traps : null,
    core,
    nodes: prover.nodes + docks.nodes,
  };
}

// ---- 可见口径 ---------------------------------------------------------------------------------------------------

/** 前两排的可见行数（B2-0002 §2：位置 0、1 可见）。 */
export const VISIBLE_ROWS = 2;

/**
 * 局面是否「盲发」：前两排没有任何颜色已知、且此刻有走得出的同色未锁定珠子的车（B2-0008 §1）。P1 没有机制，
 * 前两排的颜色都已知。
 */
export function isBlind(core: RuleCore, s: Uint8Array): boolean {
  let any = false;
  for (let k = 0; k < core.columns && !any; k++)
    for (let p = 0; p < VISIBLE_ROWS; p++) if (core.queuedColor(s, 0, k, p) >= 0) any = true;
  if (!any) return false;
  const reach = core.reachableByColor(s, 0);
  for (let k = 0; k < core.columns; k++)
    for (let p = 0; p < VISIBLE_ROWS; p++) {
      const color = core.queuedColor(s, 0, k, p);
      if (color >= 0 && (reach[color] as number) > 0) return false;
    }
  return true;
}

/**
 * 沿一串发车（列号）计盲发步数（base_blind，B2-0008 §1）：每步发车前判 `isBlind`。发车被拒即抛错（调用方先保证
 * 序列合法）。
 */
export function blindAlong(core: RuleCore, moves: readonly number[]): number {
  let s = core.initial();
  let blind = 0;
  moves.forEach((col, i) => {
    if (isBlind(core, s)) blind++;
    const next = core.dispatch(s, col);
    if (next === null) throw new Error(`blindAlong: move ${i} (column ${col}) is refused`);
    s = next;
  });
  return blind;
}

/** 从局面起按可见贪心（锁定最多、同分列号小）走到不能再发为止的步数；走到胜局是调用方的错误。 */
function greedyStepsUntilStuck(core: RuleCore, start: Uint8Array): number {
  const step = new Arena(core, 1);
  let cur = start;
  let steps = 0;
  for (;;) {
    if (core.isWin(cur, 0)) throw new Error("traps: a losing move turned out winnable");
    const n = step.expand(cur, 0, 0, true);
    if (n === 0) return steps;
    const col = step.order[0] as number;
    cur = step.buf.slice(step.offset(0, col), step.offset(0, col) + core.width);
    steps++;
  }
}

// ---- 可见贪心胜率 -----------------------------------------------------------------------------------------------

type Greedy =
  | { readonly status: "KNOWN"; readonly value: number; readonly nodes: number }
  | {
      readonly status: "BUDGET_EXHAUSTED";
      readonly nodes: number;
    };

class Exhausted {}
const EXHAUSTED = new Exhausted();

/** 每步在锁定最多的发车里均匀随机的玩家的精确胜率（贪心可达子图，B2-0008 §1）。 */
function greedyWin(core: RuleCore, nodeBudget: number): Greedy {
  const root = core.initial();
  const arena = new Arena(core, Arena.levelsFrom(core, root, 0));
  const memo = new StateTable(core.width);
  let nodes = 0;
  const visit = (buf: Uint8Array, off: number, level: number): number => {
    if (core.isWin(buf, off)) return 1;
    const id = memo.find(buf, off);
    if (id >= 0) return memo.real(id);
    if (nodes >= nodeBudget) throw EXHAUSTED;
    nodes++;
    const n = arena.expand(buf, off, level, true);
    const base = level * core.columns;
    let value = 0;
    if (n > 0) {
      const top = arena.locks[base + (arena.order[base] as number)] as number;
      let ties = 0;
      for (let i = 0; i < n; i++) {
        const col = arena.order[base + i] as number;
        if ((arena.locks[base + col] as number) !== top) break;
        value += visit(arena.buf, arena.offset(level, col), level + 1);
        ties++;
      }
      value /= ties;
    }
    memo.setReal(memo.insert(buf, off), value);
    return value;
  };
  try {
    return { status: "KNOWN", value: visit(root, 0, 0), nodes };
  } catch (error) {
    if (error === EXHAUSTED) return { status: "BUDGET_EXHAUSTED", nodes };
    throw error;
  }
}

// ---- 随机胜率 -----------------------------------------------------------------------------------------------------

/** 随机玩家的蒙特卡洛胜率：每局从 `root` 起每步在合法发车中均匀选一个，直到胜或无路可走。 */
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
  | {
      readonly status: "COMPLETE";
      readonly win: boolean;
      readonly pRand: number;
      readonly pGreedy: number;
      readonly states: number;
    }
  | { readonly status: "STATE_LIMIT"; readonly states: number };

/** 全枚举：可达状态 ≤ `stateLimit` 时给出开局的胜负与随机、贪心胜率的精确值（逆拓扑序）。 */
export function analyze(core: RuleCore, options: { readonly stateLimit: number }): AnalyzeResult {
  const limit = options.stateLimit;
  const K = core.columns;
  const root = core.initial();
  const arena = new Arena(core, Arena.levelsFrom(core, root, 0));
  const table = new StateTable(core.width, Math.min(limit, 1 << 16));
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
  return {
    status: "COMPLETE",
    win: win[rootId] === 1,
    pRand: pRand[rootId] as number,
    pGreedy: pGreedy[rootId] as number,
    states: table.size,
  };
}
