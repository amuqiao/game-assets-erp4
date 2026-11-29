// 线程池任务文件（ADR-0015 §8、B2-0006 §6）：由 worker 线程按 `file`/`export` 加载，只引用共用规则与本目录。
// 每个任务是输入的纯函数；一个子 Job 同一时刻只跑一个任务，search 的 2 个种子在任务内按序号串行。
import type { z } from "@erp4/sdk";
import {
  analyze,
  Board,
  curveRowByKey,
  DOCKS,
  Geometry,
  minDocks,
  quickReadings,
  type Readings,
  RuleCore,
  replay,
  SplitMix64,
  STATE_LIMIT,
} from "../../shared/index.ts";
import type { LevelMeasureParams, LevelMeasureResult, LevelSearchParams, LevelSearchResult } from "../job-schemas.ts";
import { NODE_BUDGET, ROLLOUTS, searchSeed } from "./climb.ts";

export type SearchInput = z.output<typeof LevelSearchParams>;
export type SearchOutput = z.output<typeof LevelSearchResult>;
export type MeasureInput = z.output<typeof LevelMeasureParams>;
export type MeasureOutput = z.output<typeof LevelMeasureResult>;

const toWire = (r: Readings) => ({ p_rand: r.pRand, p_greedy: r.pGreedy, critical: r.critical });

/** search 子 Job：同一网格、同一行，逐个种子（按给定顺序）做定向局部搜索。 */
export function searchSeeds(input: SearchInput): SearchOutput {
  const geometry = new Geometry(input.artwork.width, input.artwork.height, input.artwork.rows);
  const row = curveRowByKey(input.row_key);
  const candidates = input.seeds.map(({ index, seed }) => {
    const found = searchSeed({ geometry, row, fleets: input.fleets, seed: BigInt(seed) });
    const solved = found.status === "SOLVED";
    return {
      index,
      seed,
      status: found.status,
      level: solved
        ? {
            columns: found.columns.map((column) => column.map((car) => ({ color: car.color, seats: car.seats }))),
            level_seed: found.levelSeed,
            wait_capacity: found.waitCapacity,
            witness: [...(found.witness as readonly number[])],
          }
        : null,
      readings: found.readings === null ? null : toWire(found.readings),
      distance: found.distance,
      evaluations: found.evaluations,
      budget_exhausted: found.budgetExhausted,
    };
  });
  return { candidates };
}

/** 蒙特卡洛种子的盐：与搜索里用同一种子的随机流错开。 */
const MEASURE_SALT = 0x6d656173757265n;

/** measure 子 Job：可达状态 ≤ 上限时全枚举（精确），否则便宜档 1 024 局；另测最少车位（逐 D 三态）。 */
export function measureLevel(input: MeasureInput): MeasureOutput {
  return measure(input, { stateLimit: STATE_LIMIT, nodeBudget: NODE_BUDGET });
}

/** `measureLevel` 的本体；上限可调只为测试覆盖「超过状态上限退回便宜档」与「预算用完」。 */
export function measure(
  input: MeasureInput,
  limits: { readonly stateLimit: number; readonly nodeBudget: number },
): MeasureOutput {
  const { level } = input;
  const board = Board.of({
    width: level.artwork.width,
    height: level.artwork.height,
    rows: level.artwork.rows,
    columns: level.columns,
  });
  const core = new RuleCore(board, { docks: DOCKS, waitCapacity: level.wait_capacity });
  if (!replay(core, level.witness).won)
    throw new Error(`measure: the witness of candidate ${input.index} does not win`);
  let readings: Readings | null;
  let exact: boolean;
  let states: number | null;
  const full = analyze(core, { stateLimit: limits.stateLimit });
  if (full.status === "COMPLETE") {
    if (full.readings === null) throw new Error(`measure: candidate ${input.index} is unsolvable under full analysis`);
    readings = full.readings;
    exact = true;
    states = full.states;
  } else {
    const seed = new SplitMix64(BigInt(input.seed) ^ MEASURE_SALT).nextUint32();
    const quick = quickReadings(core, { nodeBudget: limits.nodeBudget, rollouts: ROLLOUTS.final, seed });
    if (quick.status === "UNSOLVABLE") throw new Error(`measure: candidate ${input.index} is unsolvable`);
    readings = quick.status === "SOLVED" ? quick.readings : null;
    exact = false;
    states = null;
  }
  const docks = minDocks(board, { nodeBudget: limits.nodeBudget });
  if (docks.status === "UNSOLVABLE")
    throw new Error(`measure: candidate ${input.index} is unsolvable with ${DOCKS} docks`);
  const minimum = docks.status === "KNOWN" ? docks.minDocks : null;
  return {
    index: input.index,
    readings: readings === null ? null : toWire(readings),
    exact,
    states,
    min_docks: minimum,
    budget_exhausted: readings === null || minimum === null,
  };
}
