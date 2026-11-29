// 定向局部搜索（B2-0006 §2 ② 第 1–4 步）：一个种子出一个候选。
//   1. 种子流取车数（可行车队之一）与列数（挑战档 4 列仅当车数 ≤ 30），洗牌后轮流发进各列，再取 level_seed；
//   2. 随机交换两辆车 → 在等待上限下精确求解 → 可解的算便宜档读数 → 离档位距离不增即接受；距离为 0 或评估满即停；
//   3. 求解或便宜档预算用完：这次交换不接受，计入「预算用完」次数；
//   4. 交换只换位置、不改车队，守恒自动成立。
// 当前排列不可解时，不可解的交换也接受（在不可解的排列间随机游走，直到碰到可解的）。结果只由输入决定。
import {
  Board,
  type CarSpec,
  type CurveRowSpec,
  DOCKS,
  type Geometry,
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

export interface SeedSearch {
  readonly geometry: Geometry;
  readonly row: CurveRowSpec;
  /** 每个可行车数一支车队（准入派生的结果）。 */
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
  const fleet = input.fleets[rng.below(input.fleets.length)] as readonly CarSpec[];
  const choices = columnChoices(input.row, fleet.length);
  if (choices.length === 0) throw new RangeError(`row ${input.row.key} has no column count for ${fleet.length} cars`);
  const k = choices[rng.below(choices.length)] as number;
  const order = [...fleet];
  for (let i = order.length - 1; i >= 1; i--) {
    const j = rng.below(i + 1);
    const t = order[i] as CarSpec;
    order[i] = order[j] as CarSpec;
    order[j] = t;
  }
  let columns: CarSpec[][] = Array.from({ length: k }, () => []);
  order.forEach((car, i) => {
    (columns[i % k] as CarSpec[]).push(car);
  });
  const levelSeed = rng.next().toString();

  let current = evaluate(input.geometry, columns, tier, rng);
  let evaluations = 1;
  let budgetExhausted = current.status === "BUDGET_EXHAUSTED" ? 1 : 0;
  const kinds = new Set(fleet.map((c) => `${c.color}/${c.seats}`)).size;
  while (current.distance > 0 && evaluations < EVALUATIONS_MAX && kinds >= 2) {
    const swapped = swapTwo(columns, rng);
    const next = evaluate(input.geometry, swapped, tier, rng);
    evaluations++;
    if (next.status === "BUDGET_EXHAUSTED") {
      budgetExhausted++;
      continue;
    }
    const accept = next.status === "SOLVED" ? next.distance <= current.distance : current.status !== "SOLVED";
    if (accept) {
      current = next;
      columns = swapped;
    }
  }
  const solved = current.status === "SOLVED";
  return {
    status: current.status,
    columns,
    levelSeed,
    waitCapacity: tier.waitCapacity,
    witness: solved ? current.witness : null,
    readings: solved ? current.readings : null,
    distance: solved ? current.distance : null,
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
