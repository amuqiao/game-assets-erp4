// 精测的选择与挑选（B2-0010 §2 ②–③，R32）：纯函数。
//   命中由骨架按难度模型的档位区间判：精测胜率（未舍入）落在闭区间内。到目标点的损失用于搜索与排序。
//   硬约束精测复核（R41，骨架 Constraint）：只有 PASS 能参与挑选；FAIL 与 UNKNOWN（未知无从证明满足）都记为违反硬
//   约束，该候选不参与挑选、不算「有精测读数」。
//   排序键：(命中, 有精测读数, 到目标点的损失, 候选序号)；损失有精测读数时用精测，否则用快档交出的可靠损失（加测过用
//   加测）。只排构造成功（BUILT）且不违反硬约束（构造时与精测复核）的候选。
//   每波精测：本波快档到达目标点（加测确认 L₁₉₂ = 0）的候选全部精测；本波一个都没到、且累计有精测读数的候选还不够
//   产出数时，再精测本波快档损失最小的一个。候选用完仍不够：按快档损失从小到大补测到够数。
import type { z } from "@erp4/sdk";
import { judgePrecise, type Loss, lossOf, notesOf, type ResolvedSpec } from "../../shared/index.ts";
import type { LevelBuildResult, LevelMeasureResult } from "../job-schemas.ts";

export type BuildRecord = z.output<typeof LevelBuildResult>;
export type BuiltRecord = Extract<BuildRecord, { status: "BUILT" }>;
export type Measurement = z.output<typeof LevelMeasureResult>;

export const isBuilt = (b: BuildRecord): b is BuiltRecord => b.status === "BUILT";
/** 可参加挑选：构造成功且不违反硬约束。 */
export const eligible = (b: BuildRecord): b is BuiltRecord => isBuilt(b) && b.violations.length === 0;

/** 单点正证只认可对应当次规格阈值的证明。 */
export const hasDockProof = (measurement: Measurement | null, docks: number): boolean =>
  measurement?.status === "SOLVED" &&
  measurement.readings !== null &&
  measurement.dock_proof?.status === "FEASIBLE" &&
  measurement.dock_proof.docks === docks;

/**
 * 精测复核硬约束（骨架 Constraint，B2-0008 §3.1）：已启用的约束按固定顺序全部求值，不是 PASS（FAIL 或 UNKNOWN）的
 * 原因（中文）；没有精测读数时复核不适用，为空（Q10-5，沿用现行）。
 */
export function preciseViolations(measurement: Measurement, spec: ResolvedSpec): string[] {
  if (measurement.status !== "SOLVED" || measurement.readings === null) return [];
  const proof = measurement.dock_proof;
  return notesOf(
    judgePrecise(spec, {
      blindSteps: measurement.readings.blind_steps,
      dockPressure: measurement.readings.dock_pressure,
      dockProof: proof === undefined ? null : { docks: proof.docks, status: proof.status, nodes: proof.nodes },
    }),
  );
}

/** 有精测读数且精测复核不违反硬约束的候选数。 */
export const usableMeasurements = (measurements: ReadonlyMap<number, Measurement>, spec: ResolvedSpec): number =>
  [...measurements.values()].filter((m) => m.status === "SOLVED" && preciseViolations(m, spec).length === 0).length;

/**
 * 精测胜率到目标点的损失；精测不是 SOLVED 时为 null（没有读数）。命中 = 精测胜率落在难度模型档位区间 [lo, hi] 内
 * （RS-08 §3：目标点 ± ε 要求快档与精测的估计误差都小于 ε，太严；目标点只负责同档内的多样性与排序）。
 */
export function preciseLoss(measurement: Measurement, target: number, spec: ResolvedSpec): Loss | null {
  if (measurement.status !== "SOLVED" || measurement.readings === null) return null;
  const { wins, games } = measurement.readings.l2;
  const rate = wins / games;
  const [lo, hi] = spec.difficulty.interval;
  return { ...lossOf(rate, target, spec.difficulty), hit: rate >= lo && rate <= hi };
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
  target: number,
  spec: ResolvedSpec,
): Ranked[] {
  return builds
    .filter(eligible)
    .filter((build) => {
      const m = measurements.get(build.index);
      return m === undefined || preciseViolations(m, spec).length === 0;
    })
    .map((build): Ranked => {
      const measurement = measurements.get(build.index) ?? null;
      const precise = measurement === null ? null : preciseLoss(measurement, target, spec);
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
  spec: ResolvedSpec,
): number[] {
  const usable = usableMeasurements(measurements, spec);
  if (usable >= count) return [];
  return builds
    .filter((b): b is BuiltRecord => eligible(b) && !measurements.has(b.index))
    .sort(byQuickLoss)
    .slice(0, count - usable)
    .map((b) => b.index);
}
