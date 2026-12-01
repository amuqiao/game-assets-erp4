// 线程池任务文件（ADR-0015 §8、B2-0010 §1）：由 worker 线程按 `file`/`export` 加载，只引用共用核心。
// 每个任务是输入的纯函数（一个候选一次）；Job 合同、子 Job 编排与参数哈希属出关编排（C 段），这里只是调用新核心的
// 薄壳：`buildCandidate` = 排布策略 → 受控加难 → 快档读数；`measureCandidate` = 精测（可选深测）。种子以十进制字符串传
// （uint64，Job 参数里不放 bigint）。
import {
  Board,
  type CarSpec,
  coreFor,
  createPlayerPolicy,
  DEEP_DEFAULTS,
  type DockFeasible,
  dockFeasible,
  type Games,
  type Grid,
  gameSeeds,
  type HardenLimits,
  type HardenResult,
  harden,
  isOfficialPlayer,
  L2_MODEL,
  MEASURE_GAMES,
  meanSeatsOf,
  NODE_BUDGET,
  PLAYER_STRATEGY_VERSIONS,
  Player,
  type PlayerConfig,
  PolicyCache,
  type PreciseReadings,
  playDeep,
  preciseReadings,
  type ReadingsResult,
  type ResolvedSpec,
  replay,
  SplitMix64,
  type Targets,
  type WinRate,
} from "../../shared/index.ts";
import type { PlayerRun } from "../make/config.ts";

export interface BuildInput {
  /** 已合并到 N 的网格。 */
  readonly grid: Grid;
  readonly fleet: readonly CarSpec[];
  readonly spec: ResolvedSpec;
  readonly targets: Targets;
  /** 候选子流种子（`STREAMS.candidate(root, i)`，uint64 十进制）。 */
  readonly candidate_seed: string;
  readonly limits?: Partial<HardenLimits>;
  readonly player?: PlayerRun;
}

export type BuildOutput = HardenResult;

/** 一个候选：构造 + 加难 + 快档读数（B2-0010 §2 ②）。 */
export function buildCandidate(input: BuildInput): BuildOutput {
  return harden({
    grid: input.grid,
    fleet: input.fleet,
    spec: input.spec,
    targets: input.targets,
    candidate: BigInt(input.candidate_seed),
    ...(input.limits === undefined ? {} : { limits: input.limits }),
    ...(input.player === undefined ? {} : { player: checkedPlayer(input.player) }),
  });
}

export interface MeasureInput {
  readonly grid: Grid;
  readonly columns: readonly (readonly CarSpec[])[];
  readonly witness: readonly number[];
  /** 候选子流种子（uint64 十进制）：精测对局子流 `measure:<g>`、深测 `deep:<g>` 与随机胜率的种子由它派生。 */
  readonly seed: string;
  /** 另算 L3 与 L3ᶠ（深测，B2-0008 §4）。 */
  readonly deep?: boolean;
  readonly dock_limit?: number;
  readonly official?: { readonly player: PlayerRun; readonly games: number };
  readonly experiment?: { readonly player: PlayerRun; readonly games: number };
}

export interface MeasureOutput {
  readonly precise: ReadingsResult<PreciseReadings>;
  readonly deep: { readonly l3: Games; readonly l3Full: Games } | null;
  readonly experiment: WinRate | null;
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
  if (
    input.official !== undefined &&
    (!isOfficialPlayer(checkedPlayer(input.official.player)) || input.official.games !== MEASURE_GAMES)
  )
    throw new Error("measure: official player or game count has changed");
  const requested = input.experiment;
  const player = requested === undefined ? null : checkedPlayer(requested.player);
  const precise = preciseReadings(board, { witness: input.witness, seed, candidate });
  // 最小值未知时，在规格上限独立复核能否获胜。
  const dockProof =
    precise.status === "SOLVED" && precise.readings.dockPressure === null && input.dock_limit !== undefined
      ? {
          docks: input.dock_limit,
          result: dockFeasible(board, input.dock_limit, input.witness, NODE_BUDGET.precise),
        }
      : null;
  let experiment: WinRate | null = null;
  if (precise.status === "SOLVED" && requested !== undefined && player !== null) {
    const seeds = gameSeeds(candidate, "measure", requested.games);
    const policy = createPlayerPolicy(player, meanSeatsOf(core));
    const { wins } = new Player(core, policy).play(seeds, 0, requested.games);
    experiment = { wins, games: requested.games };
  }
  return { precise, deep: input.deep === true ? deepReadings(board, candidate) : null, experiment, dockProof };
}

function checkedPlayer(run: PlayerRun): PlayerConfig {
  if (run.version !== PLAYER_STRATEGY_VERSIONS[run.config.strategy])
    throw new Error(`Unsupported player version: ${run.config.strategy} @ ${run.version}`);
  return run.config;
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
