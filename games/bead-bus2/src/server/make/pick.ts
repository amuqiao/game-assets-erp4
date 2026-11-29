// 出关的命中判定与挑选（B2-0006 §2 ③、实现修订 3C）：纯函数。
//   命中：只有精测候选能命中——精测没有任何读数预算用完，且三个判档指标都在档位区间内；未精测的一律记未命中。
//   排序键：(命中, 有精测读数, 离档位区间的距离, 离区间中心的归一距离, 种子序号)；距离用精测读数，没有时用便宜档。
//   产出只取有精测读数的候选（补测保证够数时一定够），属性里的读数都来自精测。
import type { z } from "@erp4/sdk";
import { centerDistance, type TierMiss, tierDistance, tierMisses } from "../../shared/grading.ts";
import type { Readings } from "../../shared/solver/readings.ts";
import type { Tier } from "../../shared/tiers.ts";
import type { LevelMeasureResult, SearchCandidate, Readings as WireReadings } from "../job-schemas.ts";

export type Candidate = z.output<typeof SearchCandidate>;
export type Measurement = z.output<typeof LevelMeasureResult>;

export const readingsOf = (r: z.output<typeof WireReadings>): Readings => ({
  pRand: r.p_rand,
  pGreedy: r.p_greedy,
  critical: r.critical,
});

/** 一个可解候选在挑选时的样子。 */
export interface Ranked {
  readonly candidate: Candidate;
  readonly measurement: Measurement | null;
  /** 精测读数；没精测或精测读数预算用完时为 null。 */
  readonly final: Readings | null;
  readonly hit: boolean;
  /** 离档位区间的距离（`tierDistance`），0 即三个区间都满足。 */
  readonly distance: number;
  /** 离区间中心的归一距离（`centerDistance`）。 */
  readonly center: number;
  /** 不满足的指标（按精测读数，没有时按便宜档）。 */
  readonly misses: readonly TierMiss[];
}

/** 精测读数是否命中档位。 */
export function measuredHit(measurement: Measurement, tier: Tier): boolean {
  return (
    !measurement.budget_exhausted &&
    measurement.readings !== null &&
    tierMisses(readingsOf(measurement.readings), tier).length === 0
  );
}

/** 全部可解候选按排序键排好（最好的在前）。 */
export function rankCandidates(
  candidates: readonly Candidate[],
  measurements: ReadonlyMap<number, Measurement>,
  tier: Tier,
): Ranked[] {
  const ranked = candidates.flatMap((candidate): Ranked[] => {
    if (candidate.level === null || candidate.readings === null) return [];
    const measurement = measurements.get(candidate.index) ?? null;
    const final = measurement?.readings == null ? null : readingsOf(measurement.readings);
    const used = final ?? readingsOf(candidate.readings);
    return [
      {
        candidate,
        measurement,
        final,
        hit: measurement !== null && measuredHit(measurement, tier),
        distance: tierDistance(used, tier),
        center: centerDistance(used, tier),
        misses: tierMisses(used, tier),
      },
    ];
  });
  return ranked.sort(
    (a, b) =>
      Number(b.hit) - Number(a.hit) ||
      Number(b.final !== null) - Number(a.final !== null) ||
      a.distance - b.distance ||
      a.center - b.center ||
      a.candidate.index - b.candidate.index,
  );
}
