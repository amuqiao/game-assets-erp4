// 定向局部搜索（B2-0006 §2 ② 第 1–4 步；出关改进为多起点，见 B2-0006 / B2-0007 实现修订）：一个种子出一个候选。
//   0. 种子流先取 level_seed；
//   1. 每个起点：取车队（份额车队或遮挡变体之一）与列数（挑战档 4 列仅当车数 ≤ 30），取偏置强度 β，
//      每辆车的键 = β × 本色遮挡度 + 随机数，按键从大到小排（被别色挡住的颜色靠前）后轮流发进各列；
//   2. 随机交换两辆车 → 在等待上限下精确求解 → 可解的算便宜档读数 → 离档位距离不增即接受；
//      距离为 0 或评估满即停；连续 `PLATEAU` 次评估距离没有严格变小，换一个新起点；
//   3. 求解或便宜档预算用完：这次交换不接受，计入「预算用完」次数；
//   4. 交换只换位置、不改车队，守恒自动成立。
// 当前排列不可解时，不可解的交换也接受（在不可解的排列间随机游走，直到碰到可解的）。候选取全部起点里距离最小的
// 可解排列（同距取先到的）。结果只由输入决定。
import {
  Board,
  type CarSpec,
  type CurveRowSpec,
  DOCKS,
  type Geometry,
  OCCLUSION_SCALE,
  occlusion,
  outcomeTable,
  quickReadings,
  type Readings,
  RuleCore,
  rowColumns,
  rowTier,
  type SolveStatus,
  SplitMix64,
  solve,
  type Tier,
  tierDistance,
} from "../../shared/index.ts";
import { EVALUATIONS_MAX } from "../job-schemas.ts";

/** 求解与便宜档的节点预算（每次评估各一份，B2-0006 §4）。 */
export const NODE_BUDGET = 200_000;
/** 蒙特卡洛局数：爬山只指方向，入围复核与终读用 1 024 局（B2-0008 后果与风险）。 */
export const ROLLOUTS = { climb: 64, final: 1024 } as const;
/** 换起点的门槛：连续这么多次评估离档位距离没有严格变小。 */
export const PLATEAU = 15;
/** 开局车序的偏置强度（由种子取一个）：键 = β × 遮挡度 + [0, 遮挡度刻度) 的随机数。 */
export const BIASES = [1, 3, 6] as const;

export interface SeedSearch {
  readonly geometry: Geometry;
  readonly row: CurveRowSpec;
  /** 可行车队（准入派生的结果：每个可行车数的份额车队与遮挡变体）。 */
  readonly fleets: readonly (readonly CarSpec[])[];
  readonly seed: bigint;
}

export interface SeedOutcome {
  readonly status: SolveStatus;
  readonly columns: readonly (readonly CarSpec[])[];
  readonly levelSeed: string;
  readonly waitCapacity: number;
  /** 可解时的见证与便宜档读数、离档位距离。 */
  readonly witness: readonly number[] | null;
  readonly readings: Readings | null;
  readonly distance: number | null;
  readonly evaluations: number;
  readonly budgetExhausted: number;
}

interface Tally {
  best: { readonly columns: CarSpec[][]; readonly evaluation: Evaluation } | null;
  evaluations: number;
  exhausted: number;
}

interface Evaluation {
  readonly status: SolveStatus;
  readonly witness: readonly number[] | null;
  readonly readings: Readings | null;
  /** 不可解或预算用完为 Infinity。 */
  readonly distance: number;
}

/** 这一行、这个车数可用的列数（行的列数区间 ∩ 档位里容纳该车数的形状）。 */
export function columnChoices(row: CurveRowSpec, cars: number): number[] {
  const span = rowColumns(row);
  const out: number[] = [];
  for (let k = span.min; k <= span.max; k++)
    if (
      rowTier(row).shapes.some(
        (s) => s.columns.min <= k && k <= s.columns.max && s.cars.min <= cars && cars <= s.cars.max,
      )
    )
      out.push(k);
  return out;
}

export function searchSeed(input: SeedSearch): SeedOutcome {
  const tier = rowTier(input.row);
  const rng = new SplitMix64(input.seed);
  if (input.fleets.length === 0) throw new RangeError("no feasible fleet");
  const levelSeed = rng.next().toString();
  const level = occlusion(input.geometry);
  const occluded = (car: CarSpec) => level[input.geometry.colorIndex(car.color)] as number;

  // 全部起点里最好的可解排列（距离严格更小才替换）。
  const tally: Tally = { best: null, evaluations: 0, exhausted: 0 };
  const record = (columns: CarSpec[][], e: Evaluation): void => {
    tally.evaluations++;
    if (e.status === "BUDGET_EXHAUSTED") tally.exhausted++;
    if (e.status === "SOLVED" && (tally.best === null || e.distance < tally.best.evaluation.distance))
      tally.best = { columns, evaluation: e };
  };
  let last: Evaluation | null = null;
  while (tally.evaluations < EVALUATIONS_MAX && (tally.best === null || tally.best.evaluation.distance > 0)) {
    const fleet = input.fleets[rng.below(input.fleets.length)] as readonly CarSpec[];
    const choices = columnChoices(input.row, fleet.length);
    if (choices.length === 0) throw new RangeError(`row ${input.row.key} has no column count for ${fleet.length} cars`);
    const k = choices[rng.below(choices.length)] as number;
    const bias = BIASES[rng.below(BIASES.length)] as number;
    const order = fleet
      .map((car) => ({ car, key: bias * occluded(car) + rng.below(OCCLUSION_SCALE) }))
      .sort((x, y) => y.key - x.key)
      .map((x) => x.car);
    let columns: CarSpec[][] = Array.from({ length: k }, () => []);
    order.forEach((car, i) => {
      (columns[i % k] as CarSpec[]).push(car);
    });
    let current = evaluate(input.geometry, columns, tier, rng);
    record(columns, current);
    const kinds = new Set(fleet.map((c) => `${c.color}/${c.seats}`)).size;
    let stale = 0;
    while (current.distance > 0 && tally.evaluations < EVALUATIONS_MAX && kinds >= 2 && stale < PLATEAU) {
      const swapped = swapTwo(columns, rng);
      const next = evaluate(input.geometry, swapped, tier, rng);
      record(swapped, next);
      stale = next.distance < current.distance ? 0 : stale + 1;
      if (next.status === "BUDGET_EXHAUSTED") continue;
      const accept = next.status === "SOLVED" ? next.distance <= current.distance : current.status !== "SOLVED";
      if (accept) {
        current = next;
        columns = swapped;
      }
    }
    last = current;
  }
  const { best: found, evaluations, exhausted: budgetExhausted } = tally;
  if (found !== null)
    return {
      status: "SOLVED",
      columns: found.columns,
      levelSeed,
      waitCapacity: tier.waitCapacity,
      witness: found.evaluation.witness,
      readings: found.evaluation.readings,
      distance: found.evaluation.distance,
      evaluations,
      budgetExhausted,
    };
  // 没有可解的排列：有评估预算用完就说不清（BUDGET_EXHAUSTED），否则记无解。
  if (last === null) throw new Error("searchSeed: no evaluation ran");
  return {
    status: budgetExhausted > 0 ? "BUDGET_EXHAUSTED" : "UNSOLVABLE",
    columns: [],
    levelSeed,
    waitCapacity: tier.waitCapacity,
    witness: null,
    readings: null,
    distance: null,
    evaluations,
    budgetExhausted,
  };
}

function evaluate(
  geometry: Geometry,
  columns: readonly (readonly CarSpec[])[],
  tier: Tier,
  rng: SplitMix64,
): Evaluation {
  const core = new RuleCore(new Board(geometry, columns), { docks: DOCKS, waitCapacity: tier.waitCapacity });
  const table = outcomeTable(core);
  const solved = solve(core, { nodeBudget: NODE_BUDGET, table });
  if (solved.status !== "SOLVED") return { status: solved.status, witness: null, readings: null, distance: Infinity };
  const quick = quickReadings(core, {
    nodeBudget: NODE_BUDGET,
    rollouts: ROLLOUTS.climb,
    seed: rng.nextUint32(),
    table,
  });
  if (quick.status === "BUDGET_EXHAUSTED")
    return { status: "BUDGET_EXHAUSTED", witness: null, readings: null, distance: Infinity };
  if (quick.status === "UNSOLVABLE") throw new Error("quick readings disagree with the exact solve");
  return {
    status: "SOLVED",
    witness: solved.witness,
    readings: quick.readings,
    distance: tierDistance(quick.readings, tier),
  };
}

/** 随机交换两辆不同（颜色或座位不同）的车；调用方保证车队里至少有两种车。 */
function swapTwo(columns: readonly (readonly CarSpec[])[], rng: SplitMix64): CarSpec[][] {
  const next = columns.map((c) => [...c]);
  const slots = next.flatMap((column, k) => column.map((_, i) => [k, i] as const));
  for (;;) {
    const a = rng.below(slots.length);
    let b = rng.below(slots.length - 1);
    if (b >= a) b++;
    const [ka, ia] = slots[a] as readonly [number, number];
    const [kb, ib] = slots[b] as readonly [number, number];
    const x = (next[ka] as CarSpec[])[ia] as CarSpec;
    const y = (next[kb] as CarSpec[])[ib] as CarSpec;
    if (x.color === y.color && x.seats === y.seats) continue;
    (next[ka] as CarSpec[])[ia] = y;
    (next[kb] as CarSpec[])[ib] = x;
    return next;
  }
}
