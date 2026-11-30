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
//
// 跨评估复用（P1.5，`ReadingsMemo`）：加难的同一个候选里，相邻两次评估的关只差一两辆车的位置。胜负只取决于占用、
// 等待车与各列「剩余的那段车」，所以胜负表按「指针换成剩余车数」的键存（`RuleCore.suffixKey`），每条记写入时的代号；
// 之后每换一关，按列求新旧两关的公共后缀长度，一条记录仍然有效当且仅当它每列的剩余车数都不超过「它写入以来各关
// 公共后缀的最小值」。复用的只是已证完的结论（赢或死局），预算用完从不写表，所以复用不会得出错误结论，只会让一些
// 原来预算内证不完的子求解证完（读数更常已知、值不变）。车位压力从上一次的值附近判（先判 D、再判 D−1 或 D+1），
// 判不清就退回从 D = 1 逐个判（已判过的 D 不重算），已知时与逐个判的值相同（可解性对 D 单调）。
import { DOCKS, NODE_BUDGET, ROLLOUTS, STATE_LIMIT } from "../limits.ts";
import { Mulberry32 } from "../random.ts";
import type { Board } from "../rules/board.ts";
import type { RuleCore } from "../rules/core.ts";
import { Arena } from "./arena.ts";
import { coreFor, DEAD, outcomeTable, replay } from "./solve.ts";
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
  | {
      readonly status: "SOLVED";
      readonly readings: R;
      /**
       * 结构读数（车位压力、关键步数、安全占比、决策点数；精测再加盲发）全部已知。随机胜率精确与否另记
       * `pRandExact`，不进这里（RS-03 §3.4 第 6 条：30×32 起几乎总是蒙特卡洛，结构读数其实精确）。
       */
      readonly exact: boolean;
      readonly nodes: number;
      /** 说不清的读数与原因（哪个读数、卡在哪、多少预算）；全部已知为空。 */
      readonly unknown: readonly string[];
    }
  | { readonly status: "UNSOLVABLE"; readonly nodes: number }
  | { readonly status: "BUDGET_EXHAUSTED"; readonly nodes: number };

export interface QuickOptions {
  /** 每次子求解的节点预算（默认快档 2 万）。 */
  readonly nodeBudget?: number;
  /** 已知的获胜见证（5 车位）：判可解与各 D 的重放都先用它。 */
  readonly witness?: readonly number[];
  /** 同一候选跨评估复用的胜负表与车位压力起点（加难用）；不给就每次从头算。 */
  readonly memo?: ReadingsMemo;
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
  const line = structural(board, budget, options.witness, false, options.memo);
  if (line.status !== "SOLVED") return line;
  const { readings, nodes, unknown } = line;
  return { status: "SOLVED", readings, exact: allKnown(readings), nodes, unknown };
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
    exact: allKnown(line.readings) && line.blindSteps !== null,
    nodes: line.nodes + greedy.nodes,
    unknown: [
      ...line.unknown,
      ...(line.blindSteps === null ? ["盲发步数：首选获胜线没走完"] : []),
      ...(line.traps === null && line.blindSteps !== null ? ["陷阱数：首选获胜线上有分支未判出胜负"] : []),
      ...(greedy.status === "KNOWN" ? [] : [`可见贪心胜率：用完 ${budget} 节点预算`]),
    ],
  };
}

const allKnown = (r: object): boolean => Object.values(r).every((v) => v !== null);

// ---- 胜负表 -----------------------------------------------------------------------------------------------------

/** 证明器的胜负存储：值 DEAD 或 1 + 列号；没有（或已失效）为 −1。 */
interface Outcomes {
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

  /** 实数值（可见贪心胜率用）；没有或失效为 −1。 */
  findReal(buf: Uint8Array, off: number): number {
    const id = this.valid(buf, off);
    return id < 0 ? -1 : this.table.real(id);
  }

  storeReal(buf: Uint8Array, off: number, value: number): void {
    this.core.suffixKey(buf, off, this.key);
    const id = this.table.insert(this.key, 0);
    this.table.setReal(id, value);
    this.table.setTag(id, this.memo.generation);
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
  /** 上一次评估的车位压力（已知时），下一次从它附近判。 */
  dockHint: number | null = null;
  /** 上一关各列的车（颜色、座位）的副本：调用方之后改了自己的数组也不影响判有效。 */
  private columns: { readonly color: string; readonly seats: number }[][] | null = null;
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
    this.columns = board.columns.map((column) => column.map((car) => ({ color: car.color, seats: car.seats })));
    this.generation++;
    this.since.push(new Int32Array(columns).fill(0x7fffffff));
  }

  /** 第 `generation` 代写入的表项此刻各列允许的最大剩余车数。 */
  commonSince(generation: number): Int32Array {
    return this.since[generation] as Int32Array;
  }

  /** D 个车位的复用胜负表（换成这一关的核心）。 */
  outcomes(core: RuleCore): SuffixOutcomes {
    return this.table(core.docks, core);
  }

  /** 可见贪心胜率的复用表（5 车位）。 */
  greedy(core: RuleCore): SuffixOutcomes {
    return this.table(-1, core);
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

function commonSuffix(a: readonly { color: string; seats: number }[], b: readonly { color: string; seats: number }[]) {
  let n = 0;
  while (n < a.length && n < b.length) {
    const x = a[a.length - 1 - n] as { color: string; seats: number };
    const y = b[b.length - 1 - n] as { color: string; seats: number };
    if (x.color !== y.color || x.seats !== y.seats) break;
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

// ---- 首选获胜线上的结构读数 -----------------------------------------------------------------------------------

type Line =
  | {
      readonly status: "SOLVED";
      readonly readings: StructuralReadings;
      readonly blindSteps: number | null;
      readonly traps: number | null;
      readonly core: RuleCore;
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

function structural(
  board: Board,
  budget: number,
  witness: readonly number[] | undefined,
  precise = false,
  memo?: ReadingsMemo,
): Line {
  memo?.advance(board);
  const core = coreFor(board);
  const prover = new Prover(core, budget, memo === undefined ? new PlainOutcomes(core) : memo.outcomes(core));
  const root = core.initial();
  const known = witness !== undefined && replay(core, witness).won;
  if (!known) {
    const r = prover.prove(root, 0);
    if (r === null) return { status: "BUDGET_EXHAUSTED", nodes: prover.nodes };
    if (!r) return { status: "UNSOLVABLE", nodes: prover.nodes };
  }
  const docks = dockPressure(board, budget, witness, memo);
  if (docks.status === "UNSOLVABLE") throw new Error("dock pressure: the level is unwinnable with 5 docks");
  const dockPressureValue = docks.status === "KNOWN" ? docks.docks : null;
  if (memo !== undefined && dockPressureValue !== null) memo.dockHint = dockPressureValue;
  const unknown: string[] = [];
  if (docks.status === "BUDGET_EXHAUSTED")
    unknown.push(`车位压力：D = ${docks.docks} 的求解用完 ${budget} 节点预算仍未判出可解与否`);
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
      // 这一层有分支说不清：关键步数、安全占比、决策点数都未知。快档到此为止；精测仍沿已证可赢的分支走完给盲发计数。
      if (known2)
        unknown.push(
          `关键步数、安全占比：首选获胜线第 ${moves.length + 1} 步有分支用完 ${budget} 节点预算仍未判出胜负`,
        );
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
    unknown,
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

export type Greedy =
  | { readonly status: "KNOWN"; readonly value: number; readonly nodes: number }
  | {
      readonly status: "BUDGET_EXHAUSTED";
      readonly nodes: number;
    };

class Exhausted {}
const EXHAUSTED = new Exhausted();

/**
 * 每步在锁定最多的发车里均匀随机的玩家的精确胜率（贪心可达子图，B2-0008 §1）。加难的硬约束 `p_greedy_min`（R41）
 * 每次评估也用它（快档预算，给 `reuse` 时与胜负表同一套跨评估复用：一个局面的贪心胜率同样只取决于占用、等待车与
 * 各列剩余的车）。
 */
export function greedyWin(core: RuleCore, nodeBudget: number, reuse?: ReadingsMemo): Greedy {
  const root = core.initial();
  const arena = new Arena(core, Arena.levelsFrom(core, root, 0));
  const shared = reuse?.greedy(core);
  const memo = shared === undefined ? new StateTable(core.width) : null;
  const find = (buf: Uint8Array, off: number): number => {
    if (shared !== undefined) return shared.findReal(buf, off);
    const id = (memo as StateTable).find(buf, off);
    return id < 0 ? -1 : (memo as StateTable).real(id);
  };
  const store = (buf: Uint8Array, off: number, value: number): void => {
    if (shared !== undefined) shared.storeReal(buf, off, value);
    else (memo as StateTable).setReal((memo as StateTable).insert(buf, off), value);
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

export type GreedyCheck =
  | { readonly status: "KNOWN"; readonly ok: boolean; readonly nodes: number }
  | { readonly status: "BUDGET_EXHAUSTED"; readonly nodes: number };

/**
 * 可见贪心胜率是否 ≥ `minimum`（硬约束 `p_greedy_min` 的判定，R41）：结论与 `greedyWin(...).value >= minimum` 相同，但
 * 不必算出精确值。每个局面只向子局面要「还差的那点胜率」：子局面按顺序算，累计够了就提前返回（返回的是下界）；
 * 一个局面若没够，说明它的子局面都已算完（提前返回的子局面一定把累计补够了），所以它的值是精确的——于是根上
 * 「下界 ≥ 下限」当且仅当「精确值 ≥ 下限」。只有精确值写表（可与 `greedyWin` 共用复用表）。
 */
export function greedyAtLeast(core: RuleCore, minimum: number, nodeBudget: number, reuse?: ReadingsMemo): GreedyCheck {
  if (minimum <= 0) return { status: "KNOWN", ok: true, nodes: 0 };
  const root = core.initial();
  const arena = new Arena(core, Arena.levelsFrom(core, root, 0));
  const shared = reuse?.greedy(core);
  const memo = shared === undefined ? new StateTable(core.width) : null;
  const find = (buf: Uint8Array, off: number): number => {
    if (shared !== undefined) return shared.findReal(buf, off);
    const id = (memo as StateTable).find(buf, off);
    return id < 0 ? -1 : (memo as StateTable).real(id);
  };
  const store = (buf: Uint8Array, off: number, value: number): void => {
    if (shared !== undefined) shared.storeReal(buf, off, value);
    else (memo as StateTable).setReal((memo as StateTable).insert(buf, off), value);
  };
  let nodes = 0;
  // 返回下界；`exact` 记最近一次返回是否为精确值。
  let exact = true;
  const visit = (buf: Uint8Array, off: number, level: number, need: number): number => {
    if (core.isWin(buf, off)) {
      exact = true;
      return 1;
    }
    const known = find(buf, off);
    if (known >= 0) {
      exact = true;
      return known;
    }
    if (nodes >= nodeBudget) throw EXHAUSTED;
    nodes++;
    const n = arena.expand(buf, off, level, true);
    const base = level * core.columns;
    if (n === 0) {
      store(buf, off, 0);
      exact = true;
      return 0;
    }
    const top = arena.locks[base + (arena.order[base] as number)] as number;
    let ties = 0;
    while (ties < n && (arena.locks[base + (arena.order[base + ties] as number)] as number) === top) ties++;
    const goal = need * ties;
    let sum = 0;
    for (let i = 0; i < ties; i++) {
      const col = arena.order[base + i] as number;
      const lower = visit(arena.buf, arena.offset(level, col), level + 1, Math.min(1, goal - sum));
      // 胜率不超过 1：下界到了 1 就是精确值。于是提前返回的子局面一定补够了它被要的量（< 1），累计已够 goal。
      if (lower >= 1) exact = true;
      sum += lower;
      if (!exact) return sum / ties;
      if (sum >= goal && i + 1 < ties) {
        exact = false;
        return sum / ties;
      }
    }
    const value = sum / ties;
    store(buf, off, value);
    exact = true;
    return value;
  };
  try {
    const lower = visit(root, 0, 0, minimum);
    return { status: "KNOWN", ok: lower >= minimum, nodes };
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
