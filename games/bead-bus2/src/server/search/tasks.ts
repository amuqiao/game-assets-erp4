// 线程池任务文件（ADR-0015 §8、B2-0010 §1）：由 worker 线程按 `file`/`export` 加载，只引用共用核心与出关登记表。
// 每个任务是输入的纯函数（一个候选一次）；Job 合同、子 Job 编排与参数哈希属出关编排（C 段），这里只是调用新核心的
// 薄壳：`buildCandidate` = 排布策略 → 受控加难 → 快测读数；`measureCandidate` = 精测（可选深测）。种子以十进制字符串传
// （uint64，Job 参数里不放 bigint）。
import {
  Board,
  type CarSpec,
  coreFor,
  DEEP_DEFAULTS,
  type DockFeasible,
  dockFeasible,
  type Games,
  type Grid,
  gameSeeds,
  type HardenLimits,
  type HardenResult,
  harden,
  L2_MODEL,
  meanSeatsOf,
  NODE_BUDGET,
  PolicyCache,
  type PreciseReadings,
  playDeep,
  preciseReadings,
  type ReadingsResult,
  type ResolvedSpec,
  replay,
  SplitMix64,
} from "../../shared/index.ts";
import { DIFFICULTY_MODELS, LAYOUTS, SEARCH_STRATEGIES } from "../registries.ts";

export interface BuildInput {
  /** 已合并到 N 的网格。 */
  readonly grid: Grid;
  readonly fleet: readonly CarSpec[];
  readonly spec: ResolvedSpec;
  /** 难度模型的登记名（任务按名从登记表取）。 */
  readonly model: string;
  /** 难度模型胜率的目标点。 */
  readonly target: number;
  /** 排布的登记名。 */
  readonly layout: string;
  /** 加难选择的登记名。 */
  readonly search: string;
  /** 候选子流种子（`STREAMS.candidate(root, i)`，uint64 十进制）。 */
  readonly candidate_seed: string;
  readonly limits: HardenLimits;
}

export type BuildOutput = HardenResult;

/** 一个候选：构造 + 加难 + 快测读数（B2-0010 §2 ②）。 */
export function buildCandidate(input: BuildInput): BuildOutput {
  return harden({
    grid: input.grid,
    fleet: input.fleet,
    spec: input.spec,
    model: DIFFICULTY_MODELS.get(input.model),
    target: input.target,
    layout: LAYOUTS.get(input.layout),
    search: SEARCH_STRATEGIES.get(input.search),
    candidate: BigInt(input.candidate_seed),
    limits: input.limits,
  });
}

export interface MeasureInput {
  readonly grid: Grid;
  readonly columns: readonly (readonly CarSpec[])[];
  readonly witness: readonly number[];
  /** 候选子流种子（uint64 十进制）：精测对局子流 `measure:<g>`、深测 `deep:<g>` 与随机胜率的种子由它派生。 */
  readonly seed: string;
  /** 难度模型的登记名（裁判：玩家、同族玩家与精测局数）。 */
  readonly model: string;
  /** 另算 L3 与 L3ᶠ（深测，B2-0008 §4）。 */
  readonly deep?: boolean;
  readonly dock_limit?: number;
}

export interface MeasureOutput {
  readonly precise: ReadingsResult<PreciseReadings>;
  readonly deep: { readonly l3: Games; readonly l3Full: Games } | null;
  readonly dockProof: { readonly docks: number; readonly result: DockFeasible } | null;
}

/** 一个候选的精测（B2-0008 §4）；见证重放不赢是上游缺陷，抛错。 */
export function measureCandidate(input: MeasureInput): MeasureOutput {
  const board = Board.of({
    width: input.grid.width,
    height: input.grid.height,
    rows: input.grid.rows,
    columns: input.columns,
  });
  const core = coreFor(board);
  if (!replay(core, input.witness).won) throw new Error("measure: the candidate's witness does not win");
  const candidate = BigInt(input.seed);
  const seed = new SplitMix64(candidate).nextUint32();
  const precise = preciseReadings(board, {
    model: DIFFICULTY_MODELS.get(input.model),
    witness: input.witness,
    seed,
    candidate,
  });
  // 最小值未知时，在规格上限独立复核能否获胜。
  const dockProof =
    precise.status === "SOLVED" && precise.readings.dockPressure === null && input.dock_limit !== undefined
      ? {
          docks: input.dock_limit,
          result: dockFeasible(board, input.dock_limit, input.witness, NODE_BUDGET.precise),
        }
      : null;
  return { precise, deep: input.deep === true ? deepReadings(board, candidate) : null, dockProof };
}

/** 深测（B2-0008 §4）：L3 与 L3ᶠ 各 32 局，同一子流 `deep:<g>`（成对），共用一个 L2 策略缓存。 */
export function deepReadings(board: Board, candidate: bigint): { l3: Games; l3Full: Games } {
  const seeds = gameSeeds(candidate, "deep", DEEP_DEFAULTS.games);
  const cache = new PolicyCache(L2_MODEL, meanSeatsOf(coreFor(board)));
  return {
    l3: playDeep(board, cache, seeds, 0, DEEP_DEFAULTS.games, false),
    l3Full: playDeep(board, cache, seeds, 0, DEEP_DEFAULTS.games, true),
  };
}
