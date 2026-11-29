// The thread-pool task file (ADR-0014 §4, ADR-0028 §2): loaded by a worker thread, so it imports only the shared rules.
// A task is a pure function of its input: it builds and measures the candidates of a range of indexes. Which
// candidates are kept, in what order, is decided by the caller from the indexes, never from completion order.
import { buildLevel, type LevelStats, levelRowByKey, rowMisses, seedAt, type TestLevel } from "../shared/index.ts";

export interface BatchInput {
  readonly grid: readonly string[];
  readonly rowKey: string;
  readonly baseSeed: number;
  /** The first candidate index of the batch and how many follow. */
  readonly from: number;
  readonly count: number;
}

export interface EvaluatedCandidate {
  readonly index: number;
  readonly level: TestLevel;
  readonly stats: LevelStats;
  /** Whether the level meets its curve row (达标). */
  readonly meets: boolean;
}

export interface BatchOutput {
  readonly candidates: readonly EvaluatedCandidate[];
}

export function evaluateBatch(input: BatchInput): BatchOutput {
  const row = levelRowByKey(input.rowKey);
  const candidates: EvaluatedCandidate[] = [];
  for (let index = input.from; index < input.from + input.count; index++) {
    const { level, stats } = buildLevel(input.grid, seedAt(input.baseSeed, index), row);
    const misses = rowMisses(row, {
      width: level.width,
      height: level.height,
      columns: level.columns.length,
      cars: stats.cars,
    });
    candidates.push({ index, level, stats, meets: misses.length === 0 });
  }
  return { candidates };
}
