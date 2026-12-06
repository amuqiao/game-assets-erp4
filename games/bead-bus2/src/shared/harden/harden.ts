// 一个候选的构造 + 受控加难（B2-0007 §2–§6，结构操作 O1–O4；机制按 P2-11 在加难前摆好）：朝难度模型胜率的目标点 t 爬。
// 难度模型（B2-0008 §7）给玩家、ε 与 s、按尺寸的局数与评估上限；排布与加难选择按名从登记表取。
//
//   起点 j = 0, 1, …：排布策略构造基础关（子流 `start:<j>:layout`）→ 规格要机制时摆机制（`mechanisms.ts`，子流
//         `start:<j>:mech`；摆不足下限即结束本起点 `MECHANISM_SHORT`，不跑对局）→ 评估 → 损失 L_base。
//   机制（P2-11）：O1–O4 不移动机制车、不改隧道遮挡区间的成员；每步修补后按新 S 重算冰冻数字（`Arrangement.columns`），
//         隧道超出范围即撤回（CONSTRAINT）；双车在 S 中不再相邻时见证照常成组，重放不赢交求解器。
//   评估一关：① 见证（修补的见证重放不赢交求解器，无解或预算用完撤回）；② 硬约束先于快测（R41，`constraints.ts`：全部
//         求值、UNKNOWN 优先于 FAIL，不是 PASS 即撤回、不跑快测）；③ 难度模型快测前 quick 局（`l2`：64 局，公共随机数
//         `play:<g>`，同一候选的全部评估、全部起点共用；38×52 序贯 32 / 64 局）。
//   每步：缺口 g = min(1, L ÷ L_base)；操作得分 = 效应(操作) × 推向 × d × 配比，只有「压低胜率」的操作在偏易时得正分；
//         对象在候选里按启发式取前 3（去掉禁忌）由种子挑；步长 k = clamp(⌈g·k_max⌉, 1, k_max)。
//   比较（`noise.ts`）：新关 n 与当前关 c 在共同的前若干局上成对比较——L(n) > L(c) 且显著 → 撤回「变差」；L 相等但 p̂
//         显著变化 → 撤回「越过目标」；其余接受。撤回：恢复、记禁忌 (操作, 车, 位置)、该操作 k_max 减半、耐心 + 1。
//         接受后与锚点比：L 更小且显著 → 耐心清零、锚点 = n；否则耐心 + 1。
//   偏难：当前关 p̂ + z·SE < t − ε → 结束本起点。到达：当前关 L = 0 → 加测随后 extra 局（`l2`：g = 64..255），只用这些局
//         判：L₁₉₂ = 0 → 到达，
//         停止全部起点；显著偏难 → 结束本起点；否则这一关的方向与缺口改用 p̂₁₉₂ 继续加难。
//   最好状态：按「可用的最可靠 L」（加测过的用 L₁₉₂，否则快测 L）升序，同 L 局数多者优先，再同先到者。
//   换起点与交出：耐心用尽或偏难 → 换下一个起点；评估总数达上限 → 交出全部起点里最好者；某个起点的基础关约束判定说不清
//         （D* 求解预算用完）→ 立即交出（已有起点的最好者，没有就 `READINGS_UNKNOWN`）。
// 一切随机取自候选子流，同输入逐字节同输出。

import type { DifficultyModel } from "../difficulty/types.ts";
import type { Grid } from "../features/index.ts";
import { occlusion } from "../features/occlusion.ts";
import { staticPeel } from "../features/peel.ts";
import { buildBase } from "../layouts/build.ts";
import type { LayoutStrategy } from "../layouts/types.ts";
import { DOCKS, NODE_BUDGET } from "../limits.ts";
import type { SplitMix64 } from "../random.ts";
import { Board, type CarSpec, Geometry } from "../rules/board.ts";
import type { SizeKey } from "../sizes.ts";
import { Player } from "../solver/players.ts";
import { ReadingsMemo } from "../solver/readings.ts";
import { coreFor, DEAD, replay, verify } from "../solver/solve.ts";
import { gapOf, type Loss, lossOf, pushOf, stepSize } from "../spec/loss.ts";
import { gameSeeds, STREAMS } from "../spec/streams.ts";
import type { ResolvedSpec } from "../spec/types.ts";
import { Arrangement } from "./arrangement.ts";
import { type DockChecks, judgeQuick, notesOf, slackDocksOf } from "./constraints.ts";
import { type MechanismItem, type MechanismPlan, mechanismItems, placeMechanisms } from "./mechanisms.ts";
import { NOISE_Z, paired, rateOf, significantlyHard } from "./noise.ts";
import {
  candidates,
  EFFECTS,
  type Move,
  OP_MIX,
  OPERATION_KEYS,
  type OpContext,
  type OperationKey,
  type ScoredOperation,
} from "./operations.ts";
import type { SearchStrategy } from "./search.ts";

/** 出关骨架的版本（B2-0010 §3）：操作集、约束的组合语义、停止规则、挑选规则任一处输出变化即 +1。 */
export const SKELETON_VERSION = 5;

/** 加难与快测估计的超参数（暂定，Q7-2、Q7-3、Q7-6；B2-0008 §6「优化 / 评估超参数」）。 */
export interface HardenLimits {
  /** 评估上限（每个候选）。 */
  readonly evaluations: number;
  /** 耐心：相对锚点连续这么多次评估没有显著改进就换起点。 */
  readonly patience: number;
  /** 快测每次子求解的节点预算（车位余量单点判定）。 */
  readonly quickBudget: number;
  /** 修补失败后求解器复核的节点预算。 */
  readonly verifyBudget: number;
  /** 快测局数（判接受与方向）。 */
  readonly games: number;
  /** 到达时加测的新局数（只判到达）。 */
  readonly extraGames: number;
  /** 序贯局数：先跑一半，与当前关的成对比较已显著就不补。 */
  readonly sequential: boolean;
  /** 噪声带 z。 */
  readonly z: number;
  /** 余量为 0（D* = 5）时用 D = 5 的复用胜负表提前判负（只省步数，结果不变；测试比对开 / 关用）。 */
  readonly earlyLoss: boolean;
}

/** 换起点耐心的默认值（出关配置 `stop.patience` 可覆盖）。 */
export const DEFAULT_PATIENCE = 15;

/** 骨架内部超参数（不进配置合同，写进生效配置与报告；单元测试在 shared 层可注入覆盖）。 */
export const SKELETON_LIMITS = {
  quickBudget: NODE_BUDGET.quick,
  verifyBudget: NODE_BUDGET.verify,
  z: NOISE_Z,
  earlyLoss: true,
} as const;

/** 默认值：局数、序贯与评估上限取难度模型的 `quickPlan(size)`（38×52 序贯、评估上限 200），其余为骨架默认。 */
export function hardenLimits(model: DifficultyModel, size: SizeKey): HardenLimits {
  const plan = model.quickPlan(size);
  return {
    evaluations: plan.evaluations,
    patience: DEFAULT_PATIENCE,
    games: plan.quick,
    extraGames: plan.extra,
    sequential: plan.sequential,
    ...SKELETON_LIMITS,
  };
}

/** 被接受的一个状态（基准脚本按轨迹采样精测用）。 */
export interface AcceptedState {
  readonly evaluation: number;
  readonly start: number;
  readonly columns: CarSpec[][];
  readonly witness: number[];
  readonly wins: number;
  readonly games: number;
}

/** 一个候选的输入（B2-0010 §2 ②）：合并后网格 + 车队 + 规格解析结果 + 难度模型 + 目标点 + 排布 + 候选子流。 */
export interface HardenInput {
  readonly grid: Grid;
  readonly fleet: readonly CarSpec[];
  readonly spec: ResolvedSpec;
  readonly model: DifficultyModel;
  /** 难度模型胜率的目标点。 */
  readonly target: number;
  /** 排布（服务端登记表 `layout` 按名取出的项）。 */
  readonly layout: LayoutStrategy;
  /** 加难选择（服务端登记表 `search_strategy` 按名取出的项）。 */
  readonly search: SearchStrategy;
  /** 候选子流种子 `STREAMS.candidate(root, i)`。 */
  readonly candidate: bigint;
  /** 覆盖按尺寸的默认值。 */
  readonly limits?: Partial<HardenLimits>;
  /** 每接受一个状态（含各起点的基础关）回调一次；只给基准与测试用，不影响结果。 */
  readonly onAccept?: (state: AcceptedState) => void;
}

export type RetractReason = "UNSOLVABLE" | "BUDGET_EXHAUSTED" | "CONSTRAINT" | "LOSS_UP" | "CROSSED";
export const RETRACT_REASONS: readonly RetractReason[] = [
  "UNSOLVABLE",
  "BUDGET_EXHAUSTED",
  "CONSTRAINT",
  "LOSS_UP",
  "CROSSED",
];

/** 起点为什么结束。 */
export type StartEnd =
  | "REACHED"
  | "HARD"
  | "PATIENCE"
  | "EVALUATIONS"
  | "NO_MOVE"
  | "BASE_VIOLATION"
  | "UNBUILT"
  | "MECHANISM_SHORT";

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
  /** 这一关的快测胜局数与局数（没跑 L2 的撤回为 null）。 */
  readonly wins: number | null;
  readonly games: number | null;
  /** 这一步之后当前关的可靠损失（撤回时为未变的损失；基础关撤回为 null）。 */
  readonly loss: number | null;
  /** 这一步之后当前关的加测胜率（加测过时）。 */
  readonly extra: number | null;
  /** 修补的见证不赢、改用求解器给的见证。 */
  readonly solverWitness: boolean;
}

/** 一条撤回记录（紧凑）：评估序号、起点、操作、原因，有快测读数时带胜局数与局数。 */
export interface Retracted {
  readonly evaluation: number;
  readonly start: number;
  readonly op: OperationKey | "BASE";
  readonly reason: RetractReason;
  readonly wins: number | null;
  readonly games: number | null;
}

/** 一个起点的结局与底稿快测读数（没跑快测的起点为 null）。 */
export interface StartDetail {
  readonly end: StartEnd;
  readonly wins: number | null;
  readonly games: number | null;
}

/** 交出起点的机制摆放明细：计划（名额、分到、摆上、原因）与终态关卡里的逐个机制。 */
export interface MechanismDetail extends MechanismPlan {
  readonly items: readonly MechanismItem[];
}

export interface WinCount {
  readonly wins: number;
  readonly games: number;
}

export interface HardenBuilt {
  readonly status: "BUILT";
  readonly layout: string;
  /** 交出的关卡来自第几个起点。 */
  readonly start: number;
  readonly columns: CarSpec[][];
  readonly witness: number[];
  /** 快测估计（g = 0..n−1）。 */
  readonly quick: WinCount;
  /** 加测估计（g = 64..255，到达时才有）。 */
  readonly extra: WinCount | null;
  /** 可靠损失（加测过用加测，否则快测）。只有精测能判命中。 */
  readonly loss: Loss;
  /** 加测确认到达目标点（L₁₉₂ = 0）。 */
  readonly reached: boolean;
  readonly baseLoss: number;
  readonly evaluations: number;
  readonly starts: number;
  readonly startEnds: readonly StartEnd[];
  readonly retractions: { readonly [R in RetractReason]: number };
  /** 加测次数。 */
  readonly extraTests: number;
  readonly trace: readonly TraceStep[];
  /** 全部撤回的步（含起点的基础关撤回），按评估序号。 */
  readonly retracted: readonly Retracted[];
  /** 各起点按起点顺序：结局与底稿快测读数。 */
  readonly startDetails: readonly StartDetail[];
  /** 交出起点的机制摆放明细；规格不放机制为 null。 */
  readonly mechanisms: MechanismDetail | null;
  /** 求解节点合计：修补不赢后的求解器复核 + 车位余量判定。 */
  readonly solverNodes: number;
  /** 硬约束状态（终态）：违反的写进 `violations`。 */
  readonly constraints: { readonly ok: boolean; readonly violations: readonly string[] };
  /** 策略缓存：查询数、新算的局面数（新局面占访问比例 = misses ÷ visits）。 */
  readonly cache: { readonly visits: number; readonly misses: number };
  /** 车位余量单点判定：D* 下见证重放即赢、求解判可解、判不可解、预算用完的次数。 */
  readonly dockChecks: {
    readonly replayed: number;
    readonly solved: number;
    readonly infeasible: number;
    readonly budget: number;
  };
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

/** 一关的快测估计。 */
interface Estimate {
  readonly perGame: Uint8Array;
  readonly wins: number;
}

interface Evaluated {
  readonly arr: Arrangement;
  readonly quick: Estimate;
  readonly quickLoss: Loss;
  /** 加测（g = 64..255）。 */
  extra: Estimate | null;
  extraLoss: Loss | null;
  /** 违反的硬约束（基础关兜底时非空）。 */
  readonly violations: readonly string[];
  readonly evaluation: number;
  readonly start: number;
}

/** 可靠损失与局数。 */
const reliable = (ev: Evaluated): Loss => ev.extraLoss ?? ev.quickLoss;
const reliableGames = (ev: Evaluated): number => (ev.extra ?? ev.quick).perGame.length;
/** ev 比 best 好（`betterState`）。 */
const better = (ev: Evaluated, best: Evaluated | null): boolean =>
  betterState(
    { loss: reliable(ev).loss, games: reliableGames(ev) },
    best === null ? null : { loss: reliable(best).loss, games: reliableGames(best) },
  );

type Constraints =
  | { readonly kind: "OK"; readonly violations: readonly string[] }
  | { readonly kind: "UNKNOWN"; readonly detail: string };

export function harden(input: HardenInput): HardenResult {
  const { spec, model, target } = input;
  const limits: HardenLimits = { ...hardenLimits(model, spec.size), ...input.limits };
  const geometry = new Geometry(input.grid.width, input.grid.height, input.grid.rows);
  const occ = occlusion(geometry);
  const peel = staticPeel(geometry);
  const ctx: OpContext = {
    occlusion: new Map(geometry.colorKeys.map((key, i) => [key, occ[i] as number])),
    deepest: new Map(geometry.colorKeys.map((key, i) => [key, (peel.colors[i] as { deepest: number }).deepest])),
    columns: spec.columns,
  };
  const cars = input.fleet.length;
  const beads = input.fleet.reduce((sum, car) => sum + car.seats, 0);
  const kMaxInitial = Math.max(1, Math.ceil(cars / spec.columns / 4));
  const retractions: Record<RetractReason, number> = {
    UNSOLVABLE: 0,
    BUDGET_EXHAUSTED: 0,
    CONSTRAINT: 0,
    LOSS_UP: 0,
    CROSSED: 0,
  };
  const dockChecks: DockChecks = { replayed: 0, solved: 0, infeasible: 0, budget: 0 };
  /** 求解节点：修补不赢后的求解器复核（verify）与车位余量判定（dock）。 */
  const nodeCount = { nodes: 0 };
  /** 各起点底稿的快测读数与摆放计划（按起点序号）。 */
  const baseQuick: (WinCount | undefined)[] = [];
  const plans: (MechanismPlan | undefined)[] = [];
  const trace: TraceStep[] = [];
  const startEnds: StartEnd[] = [];
  const firstChunk = limits.sequential ? Math.max(2, Math.floor(limits.games / 2)) : limits.games;
  const seeds = gameSeeds(input.candidate, "play", limits.games + limits.extraGames);
  const cache = model.createPolicy(beads / cars);
  // 同一候选的各次评估共用 D* 的胜负表（只复用已证完的结论，见 readings.ts 文件头）。
  const memo = new ReadingsMemo();
  const slackDocks = slackDocksOf(spec);
  let evaluations = 0;
  let extraTests = 0;
  let best: Evaluated | null = null;
  let fallback: Evaluated | null = null;
  let reachedLevel: Evaluated | null = null;
  let unknownBase: string | null = null;
  let shortDetail: string | null = null;
  const wantsMechanisms = spec.mechanisms !== null;
  if (spec.mechanisms !== null && "teach" in spec.mechanisms && spec.mechanisms.teach === "freeze") {
    // 冰冻教学车须是它那种颜色唯一的车（B2-0002 §5）；车队颜色与起点无关，没有就不必试。
    const perColor = new Map<string, number>();
    for (const car of input.fleet) perColor.set(car.color, (perColor.get(car.color) ?? 0) + 1);
    if (![...perColor.values()].includes(1))
      return {
        status: "BASE_UNBUILDABLE",
        code: "TEACH_INFEASIBLE",
        detail: "冰冻教学要摆在颜色唯一的车上，这幅画作的车队没有只有一辆车的颜色",
        evaluations: 0,
      };
  }
  let starts = 0;
  /** 各起点基础关的可靠损失（L_base）。 */
  const baseLosses: number[] = [];

  const lossFor = (wins: number, games: number) => lossOf(wins / games, target, model);

  /** 硬约束（骨架内部接口，B2-0008 §3.1）：全部求值不短路，UNKNOWN 优先于 FAIL。 */
  const constraints = (board: Board, witness: readonly number[]): Constraints => {
    const c = judgeQuick(spec, { board, witness, memo, dockChecks, nodeCount, budget: limits.quickBudget });
    return c.verdict === "UNKNOWN"
      ? { kind: "UNKNOWN", detail: notesOf(c, "UNKNOWN").join("；") }
      : { kind: "OK", violations: notesOf(c, "FAIL") };
  };

  /** 用难度模型玩家跑第 from..to−1 局。D* = 5 时用 D = 5 的复用胜负表提前判负；D* < 5 的死局在 5 个车位下未必是死局，不用。 */
  const play = (board: Board, from: number, count: number): Estimate => {
    const core = coreFor(board);
    let dead: ((s: Uint8Array) => boolean) | undefined;
    if (slackDocks === DOCKS && limits.earlyLoss) {
      const table = memo.outcomes(core);
      dead = (s) => table.find(s, 0) === DEAD;
    }
    const r = new Player(core, cache).play(seeds, from, count, dead);
    return { perGame: r.perGame, wins: r.wins };
  };

  /** 把估计补到 n 局（g = 0..n−1）。 */
  const extend = (board: Board, est: Estimate, n: number): Estimate => {
    const have = est.perGame.length;
    if (have >= n) return est;
    const more = play(board, have, n - have);
    const perGame = new Uint8Array(n);
    perGame.set(est.perGame);
    perGame.set(more.perGame, have);
    return { perGame, wins: est.wins + more.wins };
  };

  const evaluated = (
    arr: Arrangement,
    quick: Estimate,
    violations: readonly string[],
    evaluation: number,
    start: number,
  ): Evaluated => ({
    arr,
    quick,
    quickLoss: lossFor(quick.wins, quick.perGame.length),
    extra: null,
    extraLoss: null,
    violations,
    evaluation,
    start,
  });

  const accept = (ev: Evaluated): void => {
    if (better(ev, best)) best = ev;
    input.onAccept?.({
      evaluation: ev.evaluation,
      start: ev.start,
      columns: columnsOf(ev.arr),
      witness: ev.arr.witness(),
      wins: ev.quick.wins,
      games: ev.quick.perGame.length,
    });
  };

  /** 当前关已到快测目标（L = 0）或刚换成新关：判偏难与到达。返回本起点是否结束（及原因）。 */
  const settle = (cur: Evaluated, board: Board): StartEnd | null => {
    const q = cur.quick;
    const n = q.perGame.length;
    if (significantlyHard(q.wins / n, n, target, model.tolerance, limits.z)) return "HARD";
    if (cur.quickLoss.loss !== 0 || cur.extra !== null) return null;
    extraTests++;
    const extra = play(board, limits.games, limits.extraGames);
    cur.extra = extra;
    cur.extraLoss = lossFor(extra.wins, limits.extraGames);
    if (better(cur, best)) best = cur;
    if (cur.extraLoss.loss === 0) {
      reachedLevel = cur;
      return "REACHED";
    }
    if (significantlyHard(extra.wins / limits.extraGames, limits.extraGames, target, model.tolerance, limits.z))
      return "HARD";
    return null;
  };

  for (let start = 0; evaluations < limits.evaluations; start++) {
    starts = start + 1;
    const base = buildBase({
      layout: input.layout,
      grid: input.grid,
      fleet: input.fleet,
      columns: spec.columns,
      candidate: input.candidate,
      start,
    });
    evaluations++;
    if (!base.ok) {
      if (start === 0) return { status: "BASE_UNBUILDABLE", code: base.code, detail: base.detail, evaluations };
      startEnds.push("UNBUILT");
      continue;
    }
    let arr = Arrangement.of(base.columns, base.witness);
    if (wantsMechanisms) {
      const placed = placeMechanisms(arr, geometry, spec, STREAMS.mech(input.candidate, start));
      if (!placed.ok) {
        shortDetail = `第 ${start} 个起点：${placed.detail}`;
        trace.push(step(evaluations, start, "BASE", null, 0, false, "CONSTRAINT", null, null, null, null, false));
        startEnds.push("MECHANISM_SHORT");
        continue;
      }
      arr = placed.arr;
      plans[start] = placed.plan;
    }
    const board = new Board(geometry, columnsOf(arr));
    const witness = arr.witness();
    // 摆机制保持见证获胜（P2-12 的条件），重放不赢是摆放的缺陷。
    if (wantsMechanisms && !replay(coreFor(board), witness).won)
      throw new Error(`harden: the base witness no longer wins after placing mechanisms (start ${start})`);
    memo.advance(board);
    const c = constraints(board, witness);
    if (c.kind === "UNKNOWN") {
      trace.push(step(evaluations, start, "BASE", null, 0, false, "BUDGET_EXHAUSTED", null, null, null, null, false));
      unknownBase = `第 ${start} 个起点的基础关快测读数说不清：${c.detail}`;
      break;
    }
    const quick = play(board, 0, limits.games);
    baseQuick[start] = { wins: quick.wins, games: quick.perGame.length };
    const first = evaluated(arr, quick, c.violations, evaluations, start);
    if (c.violations.length > 0) {
      // 基础关就违反硬约束：留作兜底（没有别的起点可交时照样交出，标违反硬约束，不参与挑选），换下一个起点。
      fallback ??= first;
      trace.push(
        step(evaluations, start, "BASE", null, 0, false, "CONSTRAINT", quick.wins, limits.games, null, null, false),
      );
      startEnds.push("BASE_VIOLATION");
      continue;
    }
    accept(first);
    const end = settle(first, board);
    trace.push(
      step(
        evaluations,
        start,
        "BASE",
        null,
        0,
        true,
        null,
        quick.wins,
        limits.games,
        reliable(first).loss,
        extraRate(first),
        false,
      ),
    );
    if (end !== null) {
      baseLosses[start] = reliable(first).loss;
      startEnds.push(end);
      if (end === "REACHED") break;
      continue;
    }
    baseLosses[start] = reliable(first).loss;
    const ended = climb(first, start);
    startEnds.push(ended);
    if (ended === "REACHED") break;
  }

  function climb(from: Evaluated, start: number): StartEnd {
    const rng = STREAMS.ops(input.candidate, start);
    const kMax: Record<OperationKey, number> = { O1: kMaxInitial, O2: kMaxInitial, O3: kMaxInitial, O4: 1 };
    const taboo = new Set<string>();
    const baseLoss = reliable(from).loss;
    let cur = from;
    let anchor = from;
    let patience = 0;
    for (;;) {
      if (evaluations >= limits.evaluations) return "EVALUATIONS";
      if (patience >= limits.patience) return "PATIENCE";
      const choice = chooseMove(cur, gapOf(reliable(cur).loss, baseLoss), kMax, taboo, rng);
      if (choice === null) return "NO_MOVE";
      const { move, k } = choice;
      evaluations++;
      let next = move.apply(cur.arr, k);
      let solverWitness = false;
      let reason: RetractReason | null = null;
      const patched = next.columns();
      let board = new Board(geometry, patched ?? columnsOf(cur.arr));
      if (patched === null) reason = "CONSTRAINT";
      else if (!replay(coreFor(board), next.witness()).won) {
        const v = verify(board, next.witness(), limits.verifyBudget);
        nodeCount.nodes += v.nodes;
        if (v.status === "SOLVED") {
          next = next.withWitness(v.witness);
          solverWitness = true;
          // 新 S 重算冰冻数字后关卡会变（P2-11），须再判一次：重算不出来或新见证在重算后的关上不赢，即撤回。
          const recomputed = next.columns();
          if (recomputed === null || !replay(coreFor(new Board(geometry, recomputed)), next.witness()).won)
            reason = "CONSTRAINT";
        } else reason = v.status;
      }
      let ev: Evaluated | null = null;
      let ran: Estimate | null = null;
      if (reason === null) {
        board = new Board(geometry, columnsOf(next));
        memo.advance(board);
        const c = constraints(board, next.witness());
        if (c.kind === "UNKNOWN") reason = "BUDGET_EXHAUSTED";
        else if (c.violations.length > 0) reason = "CONSTRAINT";
        else {
          // 序贯：先跑前一半；与当前关的成对比较已显著就不补。
          let est = play(board, 0, firstChunk);
          if (firstChunk < limits.games) {
            const n = Math.min(firstChunk, cur.quick.perGame.length);
            if (!paired(cur.quick.perGame, est.perGame, n, limits.z).significant)
              est = extend(board, est, limits.games);
          }
          ran = est;
          const verdict = judgeMove(cur.quick.perGame, est.perGame, target, model, limits.z);
          if (verdict === "ACCEPT") ev = evaluated(next, est, [], evaluations, start);
          else reason = verdict;
        }
      }
      if (ev === null) {
        const why = reason as RetractReason;
        retractions[why]++;
        taboo.add(move.key);
        kMax[move.op] = Math.max(1, Math.floor(kMax[move.op] / 2));
        patience++;
        trace.push(
          step(
            evaluations,
            start,
            move.op,
            move.target,
            k,
            false,
            why,
            ran?.wins ?? null,
            ran?.perGame.length ?? null,
            reliable(cur).loss,
            extraRate(cur),
            solverWitness,
          ),
        );
        continue;
      }
      // 接受：与锚点比，显著改进才清零耐心（平台期横移耗耐心，Q7-5）。
      if (improvesOn(anchor.quick.perGame, ev.quick.perGame, target, model, limits.z)) {
        patience = 0;
        anchor = ev;
      } else patience++;
      cur = ev;
      accept(cur);
      const end = settle(cur, board);
      trace.push(
        step(
          evaluations,
          start,
          move.op,
          move.target,
          k,
          true,
          null,
          ev.quick.wins,
          ev.quick.perGame.length,
          reliable(cur).loss,
          extraRate(cur),
          solverWitness,
        ),
      );
      if (end !== null) return end;
    }
  }

  function chooseMove(
    cur: Evaluated,
    g: number,
    kMax: Record<OperationKey, number>,
    taboo: ReadonlySet<string>,
    rng: SplitMix64,
  ): { move: Move; k: number } | null {
    const loss = reliable(cur);
    const scored: ScoredOperation[] = [];
    for (const op of OPERATION_KEYS) {
      const k = op === "O4" ? 1 : stepSize(g, kMax[op]);
      const moves = allowed(
        candidates(op, cur.arr, ctx, k).filter((m) => !taboo.has(m.key)),
        cur.arr,
        k,
      );
      if (moves.length === 0) continue;
      const score = EFFECTS[op] * pushOf(loss.direction) * loss.loss * OP_MIX[op];
      scored.push({ op, score, k, moves });
    }
    const pick = input.search.select(scored, OP_MIX, rng);
    if (pick === null) return null;
    const pool = pick.moves;
    return { move: pool[rng.below(pool.length)] as Move, k: pick.k };
  }

  const found = (reachedLevel as Evaluated | null) ?? (best as Evaluated | null) ?? fallback;
  if (found === null && shortDetail !== null && startEnds.every((e) => e === "MECHANISM_SHORT" || e === "UNBUILT"))
    return { status: "BASE_UNBUILDABLE", code: "MECHANISM_SHORT", detail: shortDetail, evaluations };
  if (found === null)
    return {
      status: "READINGS_UNKNOWN",
      detail: unknownBase ?? "没有起点给出读数",
      evaluations,
    };
  const ev: Evaluated = found;
  const plan = plans[ev.start];
  return {
    status: "BUILT",
    layout: input.layout.key,
    start: ev.start,
    columns: columnsOf(ev.arr),
    witness: ev.arr.witness(),
    quick: { wins: ev.quick.wins, games: ev.quick.perGame.length },
    extra: ev.extra === null ? null : { wins: ev.extra.wins, games: ev.extra.perGame.length },
    loss: reliable(ev),
    reached: ev.extraLoss?.loss === 0,
    baseLoss: baseLosses[ev.start] ?? reliable(ev).loss,
    evaluations,
    starts,
    startEnds,
    retractions,
    extraTests,
    trace,
    retracted: trace.flatMap((t) =>
      t.reason === null
        ? []
        : [{ evaluation: t.evaluation, start: t.start, op: t.op, reason: t.reason, wins: t.wins, games: t.games }],
    ),
    startDetails: startEnds.map((end, start) => ({
      end,
      wins: baseQuick[start]?.wins ?? null,
      games: baseQuick[start]?.games ?? null,
    })),
    mechanisms: plan === undefined ? null : { ...plan, items: mechanismItems(ev.arr) },
    solverNodes: nodeCount.nodes,
    constraints: { ok: ev.violations.length === 0, violations: [...ev.violations] },
    cache: { visits: cache.visits, misses: cache.misses },
    dockChecks,
  };
}

/** 已评估过的排布的各列（必合法：评估前已判过）。 */
function columnsOf(arr: Arrangement): CarSpec[][] {
  const columns = arr.columns();
  if (columns === null) throw new Error("harden: an evaluated arrangement has an out-of-range tunnel");
  return columns;
}

/**
 * 去掉改变隧道遮挡区间成员的对象（P2-11），按原顺序最多留 3 个（调用方从中由种子挑）。没有隧道时就是前 3 个，
 * 与无机制时的挑法逐字节相同。
 */
function allowed(moves: readonly Move[], arr: Arrangement, k: number): Move[] {
  const out: Move[] = [];
  const members = arr.tunnelMembers();
  for (const move of moves) {
    if (out.length === 3) break;
    if (members === "" || move.apply(arr, k).tunnelMembers() === members) out.push(move);
  }
  return out;
}

/** 新关 `next` 与当前关 `cur` 在共同的前 n 局上成对比较（B2-0007 §6「撤回」）：变差且显著、或损失相等但 p̂ 显著变化即撤回。 */
export function judgeMove(
  cur: Uint8Array,
  next: Uint8Array,
  target: number,
  spec: Pick<DifficultyModel, "tolerance" | "scale">,
  z: number,
): "ACCEPT" | "LOSS_UP" | "CROSSED" {
  const n = Math.min(cur.length, next.length);
  const p = paired(cur, next, n, z);
  if (!p.significant) return "ACCEPT";
  const lossNext = lossOf(rateOf(next, n), target, spec).loss;
  const lossCur = lossOf(rateOf(cur, n), target, spec).loss;
  if (lossNext > lossCur) return "LOSS_UP";
  if (lossNext === lossCur) return "CROSSED";
  return "ACCEPT";
}

/** 接受的关相对锚点「L 更小且显著」（耐心清零，B2-0007 §6「接受」）。 */
export function improvesOn(
  anchor: Uint8Array,
  next: Uint8Array,
  target: number,
  spec: Pick<DifficultyModel, "tolerance" | "scale">,
  z: number,
): boolean {
  const n = Math.min(anchor.length, next.length);
  if (!paired(anchor, next, n, z).significant) return false;
  return lossOf(rateOf(next, n), target, spec).loss < lossOf(rateOf(anchor, n), target, spec).loss;
}

/**
 * 最好状态的排序（B2-0007 §6「最好状态」）：可靠 L 小者好；同 L 局数多者好；再同保留先到者（返回 false）。
 */
export function betterState(
  a: { readonly loss: number; readonly games: number },
  b: { readonly loss: number; readonly games: number } | null,
): boolean {
  return b === null || a.loss < b.loss || (a.loss === b.loss && a.games > b.games);
}

const extraRate = (ev: Evaluated): number | null =>
  ev.extra === null ? null : ev.extra.wins / ev.extra.perGame.length;

function step(
  evaluation: number,
  start: number,
  op: OperationKey | "BASE",
  target: string | null,
  k: number,
  accepted: boolean,
  reason: RetractReason | null,
  wins: number | null,
  games: number | null,
  loss: number | null,
  extra: number | null,
  solverWitness: boolean,
): TraceStep {
  return { evaluation, start, op, target, k, accepted, reason, wins, games, loss, extra, solverWitness };
}
