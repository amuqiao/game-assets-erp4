// 精测的选择与挑选（B2-0010 §2 ②–③，R32）：纯函数。
//   命中只看精测：精测 SOLVED、规格里的指标都已知、到目标点的损失 = 0。未精测的一律不命中。
//   排序键：(命中, 有精测读数, 到目标点的损失, 候选序号)；损失有精测读数时用精测（精测未知按最大偏差 + 1 计），
//   否则用快档。只排构造成功（BUILT）且不违反硬约束的候选。
//   每波精测：本波快档到达目标点（快档损失 0）的候选全部精测；本波一个都没到、且累计有精测读数的候选还不够产出数时，
//   再精测本波快档损失最小的一个（「快档损失最靠前的候选」）。候选用完仍不够：按快档损失从小到大补测到够数。
import type { z } from "@erp4/sdk";
import { type Loss, lossOf, type ResolvedSpec, type Targets } from "../../shared/index.ts";
import type { LevelBuildResult, LevelMeasureResult } from "../job-schemas.ts";

export type BuildRecord = z.output<typeof LevelBuildResult>;
export type BuiltRecord = Extract<BuildRecord, { status: "BUILT" }>;
export type Measurement = z.output<typeof LevelMeasureResult>;

export const isBuilt = (b: BuildRecord): b is BuiltRecord => b.status === "BUILT";
/** 可参加挑选：构造成功且不违反硬约束。 */
export const eligible = (b: BuildRecord): b is BuiltRecord => isBuilt(b) && b.violations.length === 0;

const carsOf = (b: BuiltRecord) => b.columns.reduce((sum, column) => sum + column.length, 0);

/** 精测读数到目标点的损失；精测不是 SOLVED 时为 null（没有读数）。 */
export function preciseLoss(
  build: BuiltRecord,
  measurement: Measurement,
  targets: Targets,
  spec: ResolvedSpec,
): Loss | null {
  if (measurement.status !== "SOLVED" || measurement.readings === null) return null;
  const r = measurement.readings;
  return lossOf(
    { dock_pressure: r.dock_pressure, safe_share: r.safe_share, critical: r.critical },
    targets,
    spec,
    "precise",
    carsOf(build),
  );
}

export interface Ranked {
  readonly build: BuiltRecord;
  readonly measurement: Measurement | null;
  /** 精测损失（有精测读数时）。 */
  readonly precise: Loss | null;
  /** 排序用的损失：有精测读数时是精测损失，否则是快档损失。 */
  readonly loss: number;
  readonly hit: boolean;
}

export function rankCandidates(
  builds: readonly BuildRecord[],
  measurements: ReadonlyMap<number, Measurement>,
  targets: Targets,
  spec: ResolvedSpec,
): Ranked[] {
  return builds
    .filter(eligible)
    .map((build): Ranked => {
      const measurement = measurements.get(build.index) ?? null;
      const precise = measurement === null ? null : preciseLoss(build, measurement, targets, spec);
      return {
        build,
        measurement,
        precise,
        loss: precise?.loss ?? build.loss,
        hit: precise?.hit === true,
      };
    })
    .sort(
      (a, b) =>
        Number(b.hit) - Number(a.hit) ||
        Number(b.precise !== null) - Number(a.precise !== null) ||
        a.loss - b.loss ||
        a.build.index - b.build.index,
    );
}

const byQuickLoss = (a: BuiltRecord, b: BuiltRecord) => a.loss - b.loss || a.index - b.index;

/** 一波构造完后要精测的候选序号（升序）。`usable` 是此前已有精测读数的候选数。 */
export function waveMeasures(wave: readonly BuildRecord[], usable: number, count: number): number[] {
  const candidates = wave.filter(eligible);
  const reached = candidates.filter((b) => b.reached).map((b) => b.index);
  if (reached.length > 0 || usable >= count) return reached.sort((a, b) => a - b);
  const best = [...candidates].sort(byQuickLoss)[0];
  return best === undefined ? [] : [best.index];
}

/** 候选用完后的补测：按快档损失从小到大，补到有精测读数的候选够 `count` 个。 */
export function topUpMeasures(
  builds: readonly BuildRecord[],
  measurements: ReadonlyMap<number, Measurement>,
  count: number,
): number[] {
  const usable = [...measurements.values()].filter((m) => m.status === "SOLVED").length;
  if (usable >= count) return [];
  return builds
    .filter((b): b is BuiltRecord => eligible(b) && !measurements.has(b.index))
    .sort(byQuickLoss)
    .slice(0, count - usable)
    .map((b) => b.index);
}
