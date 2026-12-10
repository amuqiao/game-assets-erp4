// 难度读数（B2-0008 §1–§4、B2-0009 §3）。全部按 5 个车位、不用道具（D3-62）；求解类读数未知就是未知（null），不给
// 部分值；模拟类读数（L1、L2）按局数跑完，没有未知。
//
// 公共定义——首选获胜线：从开局起，每步在「仍可赢」的合法发车里取本步锁定珠子最多者（同分取列号小）直到胜利；
// 决策点：首选线上合法发车 ≥ 2 的局面；致命一步：从可赢局面走到不可赢局面的发车（L4、D = 5 判）。
//   dock_pressure  不用道具时能赢的最少车位数 D ∈ 1..5：从 D = 1 往上逐个求解，第一个可解的 D；
//                  任一 D 预算用完且尚未找到可解 → 未知。已知见证在 D 下重放获胜即判可解（免搜索）。
//   critical       决策点中恰好 1 个合法发车仍可赢的个数（全知）。
//   decisions      决策点数。
//   fatal_share    决策点上「致命发车数 ÷ 合法发车数」之和 ÷ 决策点数；没有决策点记 0。
//   trap_depth     每个致命发车之后按可见贪心（锁定最多、同分列号小）续走到没有合法发车的步数，取下中位数与最大值；
//                  没有致命发车不写（已知、为空）。
//   blind_steps    首选线上「前两排没有颜色已知且此刻有可走出的同色珠子的车」的步数（玩家可见）。
//   base_blind     同一判据沿给定发车顺序（基础关的 S、或当前见证）计数（`blindAlong`）。
//   l1 / l2        难度模型的同族玩家与模型玩家（`l2`：L1 与 L2）各 G 局（模型的精测局数），精测子流 `measure:<g>`
//                  （两者成对共用），提前判负只读本次精测的 D = 5 胜负表。
//   p_greedy       每步在锁定最多的发车里均匀随机的玩家的精确胜率（贪心可达子图，诊断）。
//   p_rand         每步在合法发车里均匀随机：全枚举（状态 ≤ 上限）给精确值，否则蒙特卡洛。
// 机制的可见口径：神秘车与被隧道遮住的车颜色未知（`isBlind`、可见键与信念局面前瞻，P2-6 至 P2-8）。
//
// 两种测法（B2-0008 §4）：快测只有见证复核、盲发计数、车位余量单点判定（`dockFeasible`）与 L2（在 `harden.ts`）；精测 =
// 本文件的 `preciseReadings`（每次子求解 20 万节点）。每次子求解单独计预算（「每次求解 N 万」）。
//
// 跨评估复用（P1.5，`ReadingsMemo`）：加难的同一个候选里，相邻两次评估的关只差一两辆车的位置。胜负只取决于占用、
// 等待车与各列「剩余的那段车」，所以胜负表按「指针换成剩余车数」的键存（`RuleCore.suffixKey`），每条记写入时的代号；
// 之后每换一关，按列求新旧两关的公共后缀长度，一条记录仍然有效当且仅当它每列的剩余车数都不超过「它写入以来各关
// 公共后缀的最小值」。复用的只是已证完的结论（赢或死局），预算用完从不写表，所以复用不会得出错误结论，只会让一些
// 原来预算内证不完的子求解证完。车位余量单点判定的 D* 表与快测提前判负（D* = 5 时）都读它。

import { DOCKS } from "../core/limits.ts";
import { Mulberry32 } from "../core/random.ts";
import type { Board } from "../core/rules/board.ts";
import type { CarSpec } from "../core/rules/car.ts";
import { type RuleCore, VISIBLE_ROWS } from "../core/rules/core.ts";
import { type DifficultyMeta, policyFor, siblingFor } from "../difficulty/types.ts";
import { NODE_BUDGET, ROLLOUTS, STATE_LIMIT } from "../limits.ts";
import { gameSeeds } from "../spec/streams.ts";
import { Arena } from "./arena.ts";
import { meanSeatsOf, Player } from "./players.ts";
import { coreFor, DEAD, outcomeTable, replay } from "./solve.ts";
import { StateTable } from "./table.ts";

/** 一组蒙特卡洛对局的胜率估计。 */
export interface WinRate {
  readonly wins: number;
  readonly games: number;
}

/** 精测读数（B2-0008 §4）。 */
export interface PreciseReadings {
  readonly dockPressure: number | null;
  readonly critical: number | null;
  readonly decisions: number | null;
  readonly fatalShare: number | null;
  /** 陷阱深度的下中位数与最大值；没有致命发车或未知都为 null（未知时 `exact` 为假）。 */
  readonly trapDepth: number | null;
  readonly trapDepthMax: number | null;
  readonly blindSteps: number | null;
  /** 难度模型的同族玩家（`l2`：L1），只记录。 */
  readonly l1: WinRate;
  /** 难度模型的玩家（裁判）。 */
  readonly l2: WinRate;
  readonly pGreedy: number | null;
  readonly pRand: number;
  /** 随机胜率来自全枚举（精确）还是蒙特卡洛。 */
  readonly pRandExact: boolean;
  /** 全枚举时的可达状态数，超过上限为 null。 */
  readonly states: number | null;
}

export type ReadingsResult<R> =
  | {
      readonly status: "SOLVED";
      readonly readings: R;
      /**
       * 求解类读数（车位压力、关键步数、决策点数、致命率、陷阱深度、盲发步数、可见贪心胜率）全部已知。模拟类读数按局数跑完、不会
       * 未知；随机胜率精确与否另记 `pRandExact`，都不进这里。
       */
      readonly exact: boolean;
      readonly nodes: number;
      /** 说不清的读数与原因（哪个读数、卡在哪、多少预算）；全部已知为空。 */
      readonly unknown: readonly string[];
    }
  | { readonly status: "UNSOLVABLE"; readonly nodes: number }
  | { readonly status: "BUDGET_EXHAUSTED"; readonly nodes: number };

export interface PreciseOptions {
  /** 难度尺子的 meta（裁判）：玩家参数（同族玩家由它推出）与精测局数。 */
  readonly difficulty: DifficultyMeta;
  /** 每次子求解的节点预算（默认 20 万）。 */
  readonly nodeBudget?: number;
  /** 已知的获胜见证（5 车位）：判可解与各 D 的重放都先用它。 */
  readonly witness?: readonly number[];
  /** 全枚举的状态上限（默认 20 万）。 */
  readonly stateLimit?: number;
  /** 随机胜率的蒙特卡洛局数（默认 1 024）。 */
  readonly rollouts?: number;
  /** 随机胜率蒙特卡洛的 32 位种子。 */
  readonly seed: number;
  /** 候选子流种子：L1、L2 的对局子流 `measure:<g>` 由它派生。 */
  readonly candidate: bigint;
  /** 覆盖模型的精测局数（只给 shared 层的测试用）。 */
  readonly games?: number;
  /** 是否用 D = 5 胜负表提前判负（默认是；测试用它比对开 / 关结果相同）。 */
  readonly earlyLoss?: boolean;
}

/** 精测（B2-0008 §4）：结构读数、错误成本、L1 与 L2、可见贪心与随机胜率。 */
export function preciseReadings(board: Board, options: PreciseOptions): ReadingsResult<PreciseReadings> {
  const budget = options.nodeBudget ?? NODE_BUDGET.precise;
  const line = structural(board, budget, options.witness);
  if (line.status !== "SOLVED") return line;
  const core = line.core;
  const games = options.games ?? options.difficulty.games.precise;
  const seeds = gameSeeds(options.candidate, "measure", games);
  const table = line.table;
  const dead =
    options.earlyLoss === false
      ? undefined
      : (s: Uint8Array): boolean => {
          const id = table.find(s, 0);
          return id >= 0 && table.int(id) === DEAD;
        };
  const meanSeats = meanSeatsOf(core);
  const l1 = new Player(core, siblingFor(options.difficulty.player, meanSeats)).play(seeds, 0, games, dead);
  const l2 = new Player(core, policyFor(options.difficulty.player, meanSeats)).play(seeds, 0, games, dead);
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
  const r = line.readings;
  const readings: PreciseReadings = {
    ...r,
    l1: { wins: l1.wins, games },
    l2: { wins: l2.wins, games },
    pGreedy: greedy.status === "KNOWN" ? greedy.value : null,
    pRand,
    pRandExact,
    states,
  };
  return {
    status: "SOLVED",
    readings,
    exact: line.exact && greedy.status === "KNOWN",
    nodes: line.nodes + greedy.nodes,
    unknown: [...line.unknown, ...(greedy.status === "KNOWN" ? [] : [`可见贪心胜率：用完 ${budget} 节点预算`])],
  };
}

// ---- 车位余量单点判定 -----------------------------------------------------------------------------------------

export type DockFeasible =
  | { readonly status: "FEASIBLE"; readonly replayed: boolean; readonly nodes: number }
  | { readonly status: "INFEASIBLE"; readonly nodes: number }
  | { readonly status: "BUDGET_EXHAUSTED"; readonly nodes: number };

/**
 * D* 个车位能不能赢（`dock_slack_min` 的约束，D* = 5 − 余量，B2-0008 §4、B2-0009 §2）：先在 D* 下重放 `witness`，赢即
 * 可解（`replayed`）；否则在 D* 下求解（预算 `nodeBudget`，给了 `memo` 时 D* 的胜负表跨评估复用）。可解性对 D 单调，
 * 所以「D* 可解」⇔「车位压力 ≤ D*」。
 */
export function dockFeasible(
  board: Board,
  docks: number,
  witness: readonly number[],
  nodeBudget: number,
  memo?: ReadingsMemo,
): DockFeasible {
  if (!Number.isSafeInteger(docks) || docks < 1 || docks > DOCKS)
    throw new RangeError(`docks must be 1–5, got ${docks}`);
  const core = coreFor(board, docks);
  if (replay(core, witness).won) return { status: "FEASIBLE", replayed: true, nodes: 0 };
  const prover = new Prover(core, nodeBudget, memo === undefined ? new PlainOutcomes(core) : memo.outcomes(core));
  const r = prover.prove(core.initial(), 0);
  if (r === null) return { status: "BUDGET_EXHAUSTED", nodes: prover.nodes };
  return r
    ? { status: "FEASIBLE", replayed: false, nodes: prover.nodes }
    : { status: "INFEASIBLE", nodes: prover.nodes };
}

// ---- 胜负表 -----------------------------------------------------------------------------------------------------

/** 证明器的胜负存储：值 DEAD 或 1 + 列号；没有（或已失效）为 −1。 */
export interface Outcomes {
  find(buf: Uint8Array, off: number): number;
  store(buf: Uint8Array, off: number, value: number): void;
}

/** 一次评估内用的胜负表（键是状态原样）。 */
class PlainOutcomes implements Outcomes {
  readonly table: StateTable;
  constructor(core: RuleCore) {
    this.table = outcomeTable(core);
  }
  find(buf: Uint8Array, off: number): number {
    const id = this.table.find(buf, off);
    return id < 0 ? -1 : this.table.int(id);
  }
  store(buf: Uint8Array, off: number, value: number): void {
    this.table.setInt(this.table.insert(buf, off), value);
  }
}

/** 跨评估复用的胜负表（键见文件头）：一个车位数 D 一张。 */
class SuffixOutcomes implements Outcomes {
  readonly table: StateTable;
  private readonly key: Uint8Array;
  private core: RuleCore;
  private readonly memo: ReadingsMemo;

  constructor(core: RuleCore, memo: ReadingsMemo) {
    this.core = core;
    this.memo = memo;
    this.table = new StateTable(core.width);
    this.key = new Uint8Array(core.width);
  }

  /** 换成本次评估的关的核心（状态宽度相同）。 */
  use(core: RuleCore): void {
    if (core.width !== this.table.width) throw new Error("readings memo: the state width changed");
    this.core = core;
  }

  find(buf: Uint8Array, off: number): number {
    const id = this.valid(buf, off);
    return id < 0 ? -1 : this.table.int(id);
  }

  /** 有效表项的编号；没有或已失效为 −1。 */
  private valid(buf: Uint8Array, off: number): number {
    this.core.suffixKey(buf, off, this.key);
    const id = this.table.find(this.key, 0);
    if (id < 0) return -1;
    const since = this.memo.commonSince(this.table.tag(id));
    for (let k = 0; k < this.core.columns; k++)
      if (this.core.keyRemaining(this.key, k) > (since[k] as number)) return -1;
    return id;
  }

  store(buf: Uint8Array, off: number, value: number): void {
    this.core.suffixKey(buf, off, this.key);
    const id = this.table.insert(this.key, 0);
    this.table.setInt(id, value);
    this.table.setTag(id, this.memo.generation);
  }
}

/** 复用表的总条目上限：超过就整张清空重来（只损失复用，结论不变；按条目数判，确定）。 */
export const MEMO_ENTRY_LIMIT = 2_000_000;

/**
 * 同一候选加难时跨评估复用的状态（见文件头）。`advance(board)` 每次评估开头调用一次：记下这一关与上一关各列的公共
 * 后缀，供表项判有效。
 */
export class ReadingsMemo {
  /** 当前代号（第几次 `advance`，0 起）。 */
  generation = -1;
  /** 上一次评估的车位压力（已知时），下一次从它附近判（`dockPressure` 给了 memo 时）。 */
  dockHint: number | null = null;
  /** 上一关各列的车的副本：调用方之后改了自己的数组也不影响判有效。 */
  private columns: CarSpec[][] | null = null;
  /** 每代：写入以来各关各列公共后缀长度的最小值。 */
  private since: Int32Array[] = [];
  private readonly tables = new Map<number, SuffixOutcomes>();

  advance(board: Board): void {
    const prev = this.columns;
    const columns = board.columns.length;
    if (prev === null || prev.length !== columns || this.entries() > MEMO_ENTRY_LIMIT) this.clear();
    else {
      const common = new Int32Array(columns);
      for (let k = 0; k < columns; k++) common[k] = commonSuffix(prev[k] ?? [], board.columns[k] ?? []);
      for (const row of this.since)
        for (let k = 0; k < columns; k++) row[k] = Math.min(row[k] as number, common[k] as number);
    }
    this.columns = board.columns.map((column) => column.map((car) => ({ ...car })));
    this.generation++;
    this.since.push(new Int32Array(columns).fill(0x7fffffff));
  }

  /** 第 `generation` 代写入的表项此刻各列允许的最大剩余车数。 */
  commonSince(generation: number): Int32Array {
    return this.since[generation] as Int32Array;
  }

  /** D 个车位的复用胜负表（换成这一关的核心）。 */
  outcomes(core: RuleCore): Outcomes {
    return this.table(core.docks, core);
  }

  private table(slot: number, core: RuleCore): SuffixOutcomes {
    let t = this.tables.get(slot);
    if (t === undefined) {
      t = new SuffixOutcomes(core, this);
      this.tables.set(slot, t);
    } else t.use(core);
    return t;
  }

  private entries(): number {
    let n = 0;
    for (const t of this.tables.values()) n += t.table.size;
    return n;
  }

  private clear(): void {
    this.tables.clear();
    this.since = [];
    this.generation = -1;
  }
}

/**
 * 两列从队尾起相同的车数。比较结算读的全部字段（P2-9）：颜色、座位、冰冻数、双车标签。神秘与隧道只管玩家看不看得见，
 * 不改胜负，不比。冰冻读全场已发车数 = 总车数 − 剩余车数，同一候选总车数不变；双车的同伴也在剩余部分里，因而也在
 * 公共后缀里。
 */
function commonSuffix(a: readonly CarSpec[], b: readonly CarSpec[]): number {
  let n = 0;
  while (n < a.length && n < b.length) {
    const x = a[a.length - 1 - n] as CarSpec;
    const y = b[b.length - 1 - n] as CarSpec;
    if (x.color !== y.color || x.seats !== y.seats || x.freeze !== y.freeze || x.pair !== y.pair) break;
    n++;
  }
  return n;
}

// ---- 车位压力 ---------------------------------------------------------------------------------------------------

export type DockPressureResult =
  | { readonly status: "KNOWN"; readonly docks: number; readonly nodes: number }
  | { readonly status: "UNSOLVABLE"; readonly nodes: number }
  | { readonly status: "BUDGET_EXHAUSTED"; readonly docks: number; readonly nodes: number };

/**
 * 车位压力（B2-0008 §1）：最少几个车位能赢。逐个判：D = 1..5 依次判可解，第一个可解的 D；任一 D 预算用完且尚未找到
 * 可解 → 未知（`docks` 为用完的那个 D）。可解性对 D 单调（多一个车位，原来合法的发车序列照样合法、结算相同）。
 * 给了 `memo` 时先从上一次的值 h 附近判：h 可解就往下判到第一个不可解的 D（答案 D + 1），h 不可解就往上判到第一个
 * 可解的 D；途中有 D 预算用完就退回逐个判（已判过的 D 用已有结论）。所以只要逐个判能知道，这里也知道，且值相同。
 */
export function dockPressure(
  board: Board,
  nodeBudget: number,
  witness?: readonly number[],
  memo?: ReadingsMemo,
): DockPressureResult {
  let nodes = 0;
  const known = new Map<number, boolean | null>();
  const test = (docks: number): boolean | null => {
    const cached = known.get(docks);
    if (cached !== undefined) return cached;
    const core = coreFor(board, docks);
    let r: boolean | null;
    if (witness !== undefined && replay(core, witness).won) r = true;
    else {
      const prover = new Prover(core, nodeBudget, memo === undefined ? new PlainOutcomes(core) : memo.outcomes(core));
      r = prover.prove(core.initial(), 0);
      nodes += prover.nodes;
    }
    known.set(docks, r);
    return r;
  };
  const hint = memo?.dockHint ?? null;
  if (hint !== null) {
    const h = test(hint);
    if (h === true) {
      let d = hint - 1;
      for (; d >= 1; d--) {
        const r = test(d);
        if (r === false) return { status: "KNOWN", docks: d + 1, nodes };
        if (r === null) break;
      }
      if (d === 0) return { status: "KNOWN", docks: 1, nodes };
    } else if (h === false) {
      let d = hint + 1;
      for (; d <= DOCKS; d++) {
        const r = test(d);
        if (r === true) return { status: "KNOWN", docks: d, nodes };
        if (r === null) break;
      }
      if (d > DOCKS) return { status: "UNSOLVABLE", nodes };
    }
  }
  for (let docks = 1; docks <= DOCKS; docks++) {
    const r = test(docks);
    if (r === true) return { status: "KNOWN", docks, nodes };
    if (r === null) return { status: "BUDGET_EXHAUSTED", docks, nodes };
  }
  return { status: "UNSOLVABLE", nodes };
}

// ---- 首选获胜线上的结构读数与错误成本 --------------------------------------------------------------------------

interface LineReadings {
  readonly dockPressure: number | null;
  readonly critical: number | null;
  readonly decisions: number | null;
  readonly fatalShare: number | null;
  readonly trapDepth: number | null;
  readonly trapDepthMax: number | null;
  readonly blindSteps: number | null;
}

type Line =
  | {
      readonly status: "SOLVED";
      readonly readings: LineReadings;
      readonly exact: boolean;
      readonly core: RuleCore;
      /** 这次精测的 D = 5 胜负表（只含已证完的结论；L1、L2 提前判负读它）。 */
      readonly table: StateTable;
      readonly nodes: number;
      /** 说不清的读数与原因（全部已知为空）。 */
      readonly unknown: readonly string[];
    }
  | { readonly status: "UNSOLVABLE"; readonly nodes: number }
  | { readonly status: "BUDGET_EXHAUSTED"; readonly nodes: number };

/** 按单次预算证胜负的证明器（与 `solve` 同一搜索：同一展开顺序、同一预算口径）；胜负表在多次子求解之间共用。 */
class Prover {
  readonly core: RuleCore;
  readonly budget: number;
  readonly table: Outcomes;
  nodes = 0;
  private readonly arena: Arena;
  private left = 0;
  private exhausted = false;

  constructor(core: RuleCore, budget: number, table: Outcomes) {
    this.core = core;
    this.budget = budget;
    this.table = table;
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
    const v = table.find(buf, off);
    if (v >= 0) return v !== DEAD;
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
        table.store(buf, off, 1 + col);
        return true;
      }
      if (this.exhausted) return false;
    }
    table.store(buf, off, DEAD);
    return false;
  }
}

/** 下中位数（升序第 ⌊(n − 1) ÷ 2⌋ 个）：陷阱深度是整数属性。 */
export function lowerMedian(values: readonly number[]): number {
  if (values.length === 0) throw new RangeError("lowerMedian of nothing");
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)] as number;
}

function structural(board: Board, budget: number, witness: readonly number[] | undefined): Line {
  const core = coreFor(board);
  const outcomes = new PlainOutcomes(core);
  const prover = new Prover(core, budget, outcomes);
  const root = core.initial();
  const known = witness !== undefined && replay(core, witness).won;
  if (!known) {
    const r = prover.prove(root, 0);
    if (r === null) return { status: "BUDGET_EXHAUSTED", nodes: prover.nodes };
    if (!r) return { status: "UNSOLVABLE", nodes: prover.nodes };
  }
  const docks = dockPressure(board, budget, witness);
  if (docks.status === "UNSOLVABLE") throw new Error("dock pressure: the level is unwinnable with 5 docks");
  const unknown: string[] = [];
  if (docks.status === "BUDGET_EXHAUSTED")
    unknown.push(`车位压力：D = ${docks.docks} 的求解用完 ${budget} 节点预算仍未判出可解与否`);
  const K = core.columns;
  const W = core.width;
  const step = new Arena(core, 1);
  let cur = root.slice();
  let decisions = 0;
  let critical = 0;
  let fatalSum = 0;
  let blind = 0;
  let lineKnown = true;
  const depths: number[] = [];
  const wins: (boolean | null)[] = Array<boolean | null>(K).fill(null);
  let steps = 0;
  while (!core.isWin(cur, 0)) {
    if (isBlind(core, cur)) blind++;
    const n = step.expand(cur, 0, 0, false);
    let winners = 0;
    let pick = -1;
    let unknownHere = false;
    wins.fill(null);
    for (let i = 0; i < n; i++) {
      const col = step.order[i] as number;
      const r = prover.prove(step.buf, step.offset(0, col));
      wins[col] = r;
      if (r === null) {
        unknownHere = true;
        continue;
      }
      if (!r) continue;
      winners++;
      if (pick < 0 || (step.locks[col] as number) > (step.locks[pick] as number)) pick = col;
    }
    if (unknownHere) {
      // 这一层有分支说不清：关键步数、决策点数、致命率、陷阱深度都未知；仍沿已证可赢的分支走完给盲发计数。
      if (lineKnown)
        unknown.push(
          `关键步数、致命率、陷阱深度：首选获胜线第 ${steps + 1} 步有分支用完 ${budget} 节点预算仍未判出胜负`,
        );
      lineKnown = false;
      if (pick < 0) break;
    } else {
      if (pick < 0) throw new Error("readings: a winnable position has no winning move");
      if (n >= 2) {
        decisions++;
        fatalSum += (n - winners) / n;
        if (winners === 1) critical++;
        for (let i = 0; i < n; i++) {
          const col = step.order[i] as number;
          if (wins[col] === false)
            depths.push(greedyStepsUntilStuck(core, step.buf.slice(step.offset(0, col), step.offset(0, col) + W)));
        }
      }
    }
    steps++;
    cur = step.buf.slice(step.offset(0, pick), step.offset(0, pick) + W);
  }
  const lineComplete = core.isWin(cur, 0);
  if (!lineComplete) unknown.push("盲发步数：首选获胜线没走完");
  const readings: LineReadings = {
    dockPressure: docks.status === "KNOWN" ? docks.docks : null,
    critical: lineKnown ? critical : null,
    decisions: lineKnown ? decisions : null,
    fatalShare: lineKnown ? (decisions === 0 ? 0 : fatalSum / decisions) : null,
    trapDepth: lineKnown && depths.length > 0 ? lowerMedian(depths) : null,
    trapDepthMax: lineKnown && depths.length > 0 ? Math.max(...depths) : null,
    blindSteps: lineComplete ? blind : null,
  };
  return {
    status: "SOLVED",
    readings,
    exact: docks.status === "KNOWN" && lineKnown && lineComplete,
    core,
    table: outcomes.table,
    nodes: prover.nodes + docks.nodes,
    unknown,
  };
}

// ---- 可见口径 ---------------------------------------------------------------------------------------------------

/**
 * 局面是否「盲发」：前两排有车、但没有任何颜色已知且此刻有走得出的同色未锁定珠子的车（B2-0008 §1）。神秘车与被
 * 遮的车颜色未知（R13「算位置不算信息」，P2-8）。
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
      if (color >= 0 && !core.isHidden(s, 0, k, p) && (reach[color] as number) > 0) return false;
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
    if (core.isWin(cur, 0)) throw new Error("trap depth: a fatal move turned out winnable");
    const n = step.expand(cur, 0, 0, true);
    if (n === 0) return steps;
    const col = step.order[0] as number;
    cur = step.buf.slice(step.offset(0, col), step.offset(0, col) + core.width);
    steps++;
  }
}

// ---- 可见贪心胜率 -----------------------------------------------------------------------------------------------

export type Greedy =
  | { readonly status: "KNOWN"; readonly value: number; readonly nodes: number }
  | {
      readonly status: "BUDGET_EXHAUSTED";
      readonly nodes: number;
    };

class Exhausted {}
const EXHAUSTED = new Exhausted();

/** 每步在锁定最多的发车里均匀随机的玩家的精确胜率（贪心可达子图，B2-0008 §1，诊断量 `p_greedy`）。 */
export function greedyWin(core: RuleCore, nodeBudget: number): Greedy {
  const root = core.initial();
  const arena = new Arena(core, Arena.levelsFrom(core, root, 0));
  const memo = new StateTable(core.width);
  const find = (buf: Uint8Array, off: number): number => {
    const id = memo.find(buf, off);
    return id < 0 ? -1 : memo.real(id);
  };
  const store = (buf: Uint8Array, off: number, value: number): void => {
    memo.setReal(memo.insert(buf, off), value);
  };
  let nodes = 0;
  const visit = (buf: Uint8Array, off: number, level: number): number => {
    if (core.isWin(buf, off)) return 1;
    const known = find(buf, off);
    if (known >= 0) return known;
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
    store(buf, off, value);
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
