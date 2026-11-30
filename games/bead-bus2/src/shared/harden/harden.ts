// 一个候选的构造 + 受控加难（B2-0007 §2–§6，只有结构操作 O1–O4；机制 M1–M4 属 P2）。
//
//   起点 j = 0, 1, …：排布策略构造基础关（子流 `start:<j>:layout`）→ 快档读数 → 损失 L_base。
//   每步：缺口 g = min(1, L ÷ L_base)；操作得分 = Σ_m 效应(操作, m) × 推向(m) × d_m × w_m × 配比；取最高（同分按
//         种子）；对象在候选里按启发式取前 3（去掉禁忌）由种子挑；步长 k = clamp(⌈g·k_max⌉, 1, k_max)。
//   复核：重放修补后的见证；不赢交求解器（20 万节点），无解或预算用完撤回。硬约束（R41，不进损失）：规格设了
//         `blind_max` 时沿见证的盲发 ≤ 上限；设了 `p_greedy_min` 时快档预算下的可见贪心胜率 ≥ 下限（预算用完按读数
//         未知处理）。快档读数有未知 → 撤回（预算用完）。损失不升即接受（严格下降清耐心，持平计耐心）。
//   撤回：恢复、记禁忌 (操作, 车, 位置)、该操作 k_max 减半（下限 1）、计耐心。
//   停止：L = 0 即停；连续 P 次未严格下降 → 换下一个起点；评估总数达上限 → 交出全部起点中损失最小者（同损失先到者）。
//         某个起点的基础关快档读数说不清（预算用完）→ 立即交出：已有起点的最好者，没有就 `READINGS_UNKNOWN`（详情写哪个
//         读数、卡在哪、多少预算）。基础关是该排布最易的起点，它都判不清，后面的起点同样大概率判不清（RS-03 §3.4：火箭
//         升空 60 个起点白跑约 8 分钟）。
// 一切随机取自候选子流（`STREAMS.layout` / `STREAMS.ops`），同输入逐字节同输出。
import type { Grid } from "../features/index.ts";
import { occlusion } from "../features/occlusion.ts";
import { staticPeel } from "../features/peel.ts";
import { buildBase } from "../layouts/build.ts";
import { NODE_BUDGET } from "../limits.ts";
import type { SplitMix64 } from "../random.ts";
import { Board, type CarSpec, Geometry } from "../rules/board.ts";
import { blindAlong, greedyWin, quickReadings, ReadingsMemo, type StructuralReadings } from "../solver/readings.ts";
import { coreFor, replay, verify } from "../solver/solve.ts";
import { gapOf, type Loss, lossOf, pushOf, stepSize } from "../spec/loss.ts";
import { STREAMS } from "../spec/streams.ts";
import { METRICS, type ResolvedSpec, type Targets } from "../spec/types.ts";
import { Arrangement } from "./arrangement.ts";
import {
  candidates,
  EFFECTS,
  type Move,
  OP_MIX,
  OPERATION_KEYS,
  type OpContext,
  type OperationKey,
} from "./operations.ts";

/** 加难的超参数（暂定，Q7-2；B2-0008 §6「优化超参数」）。 */
export interface HardenLimits {
  /** 评估上限（每个候选）。 */
  readonly evaluations: number;
  /** 耐心：连续这么多次评估损失未严格下降就换起点。 */
  readonly patience: number;
  /** 快档每次子求解的节点预算。 */
  readonly quickBudget: number;
  /** 修补失败后求解器复核的节点预算。 */
  readonly verifyBudget: number;
}

export const HARDEN_LIMITS: HardenLimits = {
  evaluations: 300,
  patience: 15,
  quickBudget: NODE_BUDGET.quick,
  verifyBudget: NODE_BUDGET.verify,
};

/** 一个候选的输入（B2-0010 §2 ②）：合并后网格 + 车队 + 规格解析结果 + 目标点 + 候选子流。 */
export interface HardenInput {
  readonly grid: Grid;
  readonly fleet: readonly CarSpec[];
  readonly spec: ResolvedSpec;
  readonly targets: Targets;
  /** 候选子流种子 `STREAMS.candidate(root, i)`。 */
  readonly candidate: bigint;
  readonly limits?: Partial<HardenLimits>;
}

export type RetractReason = "UNSOLVABLE" | "BUDGET_EXHAUSTED" | "LOSS_UP" | "CONSTRAINT";

/** 加难轨迹的一步。 */
export interface TraceStep {
  /** 第几次评估（1 起）。 */
  readonly evaluation: number;
  readonly start: number;
  /** `BASE` 是起点的基础关评估。 */
  readonly op: OperationKey | "BASE";
  /** 对象的开局位置「列-序号」（操作前）。 */
  readonly target: string | null;
  readonly k: number;
  readonly accepted: boolean;
  readonly reason: RetractReason | null;
  /** 这一步之后的当前损失（撤回时为未变的损失）。 */
  readonly loss: number | null;
  /** 修补的见证不赢、改用求解器给的见证。 */
  readonly solverWitness: boolean;
}

export interface HardenBuilt {
  readonly status: "BUILT";
  readonly layout: string;
  /** 交出的关卡来自第几个起点。 */
  readonly start: number;
  readonly columns: CarSpec[][];
  readonly witness: number[];
  readonly readings: StructuralReadings;
  readonly loss: Loss;
  /** 到达目标点（快档损失 0）。只有精测能判命中。 */
  readonly reached: boolean;
  readonly baseLoss: number;
  readonly evaluations: number;
  readonly starts: number;
  readonly retractions: { readonly [R in RetractReason]: number };
  readonly trace: readonly TraceStep[];
  /** 硬约束状态（终态）：P1 只有盲发上限；违反的写进 `violations`。 */
  readonly constraints: { readonly ok: boolean; readonly violations: readonly string[] };
}

export type HardenResult =
  | HardenBuilt
  | {
      readonly status: "BASE_UNBUILDABLE";
      readonly code: string;
      readonly detail: string;
      readonly evaluations: number;
    }
  | { readonly status: "READINGS_UNKNOWN"; readonly detail: string; readonly evaluations: number };

interface Evaluated {
  readonly arr: Arrangement;
  readonly readings: StructuralReadings;
  /** 快档预算下的可见贪心胜率（规格设了 `p_greedy_min` 才算）。 */
  readonly pGreedy: number | null;
  /** 违反的硬约束（R41），空 = 满足。 */
  readonly violations: readonly string[];
  readonly loss: Loss;
  readonly value: number;
}

export function harden(input: HardenInput): HardenResult {
  const limits: HardenLimits = { ...HARDEN_LIMITS, ...input.limits };
  const { spec, targets } = input;
  const geometry = new Geometry(input.grid.width, input.grid.height, input.grid.rows);
  const occ = occlusion(geometry);
  const peel = staticPeel(geometry);
  const ctx: OpContext = {
    occlusion: new Map(geometry.colorKeys.map((key, i) => [key, occ[i] as number])),
    deepest: new Map(geometry.colorKeys.map((key, i) => [key, (peel.colors[i] as { deepest: number }).deepest])),
    columns: spec.columns,
  };
  const cars = input.fleet.length;
  const kMaxInitial = Math.max(1, Math.ceil(cars / spec.columns / 4));
  const retractions: Record<RetractReason, number> = { UNSOLVABLE: 0, BUDGET_EXHAUSTED: 0, LOSS_UP: 0, CONSTRAINT: 0 };
  const trace: TraceStep[] = [];
  let evaluations = 0;
  let best: { ev: Evaluated; start: number; baseLoss: number } | null = null;
  let starts = 0;
  let unknownBase: string | null = null;
  let fallback: { ev: Evaluated; start: number; baseLoss: number } | null = null;
  // 同一候选的各次评估共用胜负表与车位压力起点（只复用已证完的结论，见 readings.ts 文件头）。
  const memo = new ReadingsMemo();

  /** 最近一次读数说不清的原因。 */
  let unknownDetail = "";
  const evaluate = (arr: Arrangement): Evaluated | "UNKNOWN" => {
    const board = new Board(geometry, arr.columns());
    const witness = arr.witness();
    const violations: string[] = [];
    if (spec.blindMax !== null) {
      const blind = blindAlong(coreFor(board), witness);
      if (blind > spec.blindMax) violations.push(`盲发 ${blind} > blind_max ${spec.blindMax}`);
    }
    const r = quickReadings(board, { nodeBudget: limits.quickBudget, witness, memo });
    if (r.status !== "SOLVED") throw new Error(`harden: a level whose witness wins reads as ${r.status}`);
    const values = { dock_pressure: r.readings.dockPressure, critical: r.readings.critical };
    const loss = lossOf(values, targets, spec, "quick", cars);
    if (loss.loss === null) {
      unknownDetail = r.unknown.join("；");
      return "UNKNOWN";
    }
    let pGreedy: number | null = null;
    if (spec.pGreedyMin !== null) {
      const g = greedyWin(coreFor(board), limits.quickBudget, memo);
      if (g.status !== "KNOWN") {
        unknownDetail = `可见贪心胜率：用完 ${limits.quickBudget} 节点预算`;
        return "UNKNOWN";
      }
      if (g.value < spec.pGreedyMin)
        violations.push(`可见贪心胜率 ${Math.round(g.value * 10_000) / 10_000} < p_greedy_min ${spec.pGreedyMin}`);
      pGreedy = g.value;
    }
    return { arr, readings: r.readings, loss, value: loss.loss, pGreedy, violations };
  };

  const offer = (ev: Evaluated, start: number, baseLoss: number): void => {
    if (best === null || ev.value < best.ev.value) best = { ev, start, baseLoss };
  };

  for (let start = 0; evaluations < limits.evaluations; start++) {
    starts = start + 1;
    const base = buildBase({
      layout: spec.layout,
      grid: input.grid,
      fleet: input.fleet,
      columns: spec.columns,
      candidate: input.candidate,
      start,
    });
    evaluations++;
    if (!base.ok) {
      if (start === 0) return { status: "BASE_UNBUILDABLE", code: base.code, detail: base.detail, evaluations };
      continue;
    }
    const first = evaluate(Arrangement.of(base.columns, base.witness));
    if (first !== "UNKNOWN" && first.violations.length > 0) {
      // 基础关就违反硬约束：留作兜底（没有别的起点可交时照样交出，标违反硬约束，不参与挑选），换下一个起点。
      fallback ??= { ev: first, start, baseLoss: first.value };
      trace.push(step(evaluations, start, "BASE", null, 0, false, "CONSTRAINT", null, false));
      continue;
    }
    if (first === "UNKNOWN") {
      trace.push(step(evaluations, start, "BASE", null, 0, false, "BUDGET_EXHAUSTED", null, false));
      unknownBase = `第 ${start} 个起点的基础关快档读数说不清：${unknownDetail}`;
      break;
    }
    const baseLoss = first.value;
    trace.push(step(evaluations, start, "BASE", null, 0, true, null, baseLoss, false));
    offer(first, start, baseLoss);
    if (baseLoss === 0) break;
    const reached = climb(first, start, baseLoss);
    if (reached) break;
  }

  function climb(from: Evaluated, start: number, baseLoss: number): boolean {
    const rng = STREAMS.ops(input.candidate, start);
    const kMax: Record<OperationKey, number> = { O1: kMaxInitial, O2: kMaxInitial, O3: kMaxInitial, O4: 1 };
    const taboo = new Set<string>();
    let cur = from;
    let patience = 0;
    while (evaluations < limits.evaluations && patience < limits.patience) {
      const g = gapOf(cur.value, baseLoss);
      const choice = chooseMove(cur, g, kMax, taboo, rng);
      if (choice === null) return false;
      const { move, k } = choice;
      evaluations++;
      let next = move.apply(cur.arr, k);
      let solverWitness = false;
      let reason: RetractReason | null = null;
      const board = new Board(geometry, next.columns());
      if (!replay(coreFor(board), next.witness()).won) {
        const v = verify(board, next.witness(), limits.verifyBudget);
        if (v.status === "SOLVED") {
          next = next.withWitness(v.witness);
          solverWitness = true;
        } else reason = v.status;
      }
      let ev: Evaluated | null = null;
      if (reason === null) {
        const r = evaluate(next);
        if (r === "UNKNOWN") reason = "BUDGET_EXHAUSTED";
        else if (r.violations.length > 0) reason = "CONSTRAINT";
        else if (r.value > cur.value) reason = "LOSS_UP";
        else ev = r;
      }
      if (ev === null) {
        const why = reason as RetractReason;
        retractions[why]++;
        taboo.add(move.key);
        kMax[move.op] = Math.max(1, Math.floor(kMax[move.op] / 2));
        patience++;
        trace.push(step(evaluations, start, move.op, move.target, k, false, why, cur.value, solverWitness));
        continue;
      }
      patience = ev.value < cur.value ? 0 : patience + 1;
      cur = ev;
      trace.push(step(evaluations, start, move.op, move.target, k, true, null, cur.value, solverWitness));
      offer(cur, start, baseLoss);
      if (cur.value === 0) return true;
    }
    return false;
  }

  function chooseMove(
    cur: Evaluated,
    g: number,
    kMax: Record<OperationKey, number>,
    taboo: ReadonlySet<string>,
    rng: SplitMix64,
  ): { move: Move; k: number } | null {
    const scored: { op: OperationKey; score: number; k: number; moves: Move[] }[] = [];
    for (const op of OPERATION_KEYS) {
      const k = op === "O4" ? 1 : stepSize(g, kMax[op]);
      const moves = candidates(op, cur.arr, ctx, k).filter((m) => !taboo.has(m.key));
      if (moves.length === 0) continue;
      let score = 0;
      for (const term of cur.loss.terms)
        score += EFFECTS[op][term.metric] * pushOf(term) * term.distance * spec.weights[term.metric] * OP_MIX[op];
      scored.push({ op, score, k, moves });
    }
    if (scored.length === 0) return null;
    const top = Math.max(...scored.map((s) => s.score));
    const tied = scored.filter((s) => s.score === top);
    const pick =
      tied.length === 1 ? (tied[0] as (typeof tied)[number]) : (tied[rng.below(tied.length)] as (typeof tied)[number]);
    const pool = pick.moves.slice(0, 3);
    return { move: pool[rng.below(pool.length)] as Move, k: pick.k };
  }

  const found = (best as { ev: Evaluated; start: number; baseLoss: number } | null) ?? fallback;
  if (found === null)
    return {
      status: "READINGS_UNKNOWN",
      detail: unknownBase ?? "没有起点给出读数",
      evaluations,
    };
  const { ev } = found;
  const witness = ev.arr.witness();
  const violations = [...ev.violations];
  return {
    status: "BUILT",
    layout: spec.layout,
    start: found.start,
    columns: ev.arr.columns(),
    witness,
    readings: ev.readings,
    loss: ev.loss,
    reached: ev.value === 0,
    baseLoss: found.baseLoss,
    evaluations,
    starts,
    retractions,
    trace,
    constraints: { ok: violations.length === 0, violations },
  };
}

function step(
  evaluation: number,
  start: number,
  op: OperationKey | "BASE",
  target: string | null,
  k: number,
  accepted: boolean,
  reason: RetractReason | null,
  loss: number | null,
  solverWitness: boolean,
): TraceStep {
  return { evaluation, start, op, target, k, accepted, reason, loss, solverWitness };
}

/** 规格里有目标的指标（报告与选操作用）。 */
export const targetedMetrics = (targets: Targets) => METRICS.filter((m) => targets[m] !== undefined);
