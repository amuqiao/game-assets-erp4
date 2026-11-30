// 线程池任务文件（ADR-0015 §8、B2-0010 §1）：由 worker 线程按 `file`/`export` 加载，只引用共用核心。
// 每个任务是输入的纯函数（一个候选一次）；Job 合同、子 Job 编排与参数哈希属出关编排（C 段），这里只是调用新核心的
// 薄壳：`buildCandidate` = 排布策略 → 受控加难 → 快档读数；`measureCandidate` = 精测。种子以十进制字符串传
// （uint64，Job 参数里不放 bigint）。
import {
  Board,
  type CarSpec,
  coreFor,
  type Grid,
  type HardenLimits,
  type HardenResult,
  harden,
  type PreciseReadings,
  preciseReadings,
  type ReadingsResult,
  type ResolvedSpec,
  replay,
  SplitMix64,
  type Targets,
} from "../../shared/index.ts";

export interface BuildInput {
  /** 已合并到 N 的网格。 */
  readonly grid: Grid;
  readonly fleet: readonly CarSpec[];
  readonly spec: ResolvedSpec;
  readonly targets: Targets;
  /** 候选子流种子（`STREAMS.candidate(root, i)`，uint64 十进制）。 */
  readonly candidate_seed: string;
  readonly limits?: Partial<HardenLimits>;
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
  });
}

export interface MeasureInput {
  readonly grid: Grid;
  readonly columns: readonly (readonly CarSpec[])[];
  readonly witness: readonly number[];
  /** 蒙特卡洛种子由它派生（uint64 十进制）。 */
  readonly seed: string;
}

export type MeasureOutput = ReadingsResult<PreciseReadings>;

/** 一个候选的精测（B2-0008 §4）；见证重放不赢是上游缺陷，抛错。 */
export function measureCandidate(input: MeasureInput): MeasureOutput {
  const board = Board.of({
    width: input.grid.width,
    height: input.grid.height,
    rows: input.grid.rows,
    columns: input.columns,
  });
  if (!replay(coreFor(board), input.witness).won) throw new Error("measure: the candidate's witness does not win");
  const seed = new SplitMix64(BigInt(input.seed)).nextUint32();
  return preciseReadings(board, { witness: input.witness, seed });
}
