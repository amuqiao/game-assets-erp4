// 精测的选择与挑选（B2-0010 §2 ②–③，R32）：纯函数。
//   命中由骨架按难度模型的档位区间判：精测胜率（未舍入）落在闭区间内。到目标点的损失用于搜索与排序。
//   硬约束精测复核（R41，骨架 Constraint）：只有 PASS 能参与挑选；FAIL 与 UNKNOWN（未知无从证明满足）都记为违反硬
//   约束，该候选不参与挑选、不算「有精测读数」。
//   可挑（Q10-5）：构造成功、构造时不违反硬约束、精测 SOLVED（有读数）且精测复核通过。没精测或精测没有读数的候选
//   既判不了命中、也复核不了约束，一律不可挑。
//   排序键：(命中, 到目标点的精测损失, 候选序号)。
//   每波精测：本波快档到达目标点（加测确认 L₁₉₂ = 0）的候选全部精测；本波一个都没到、且累计有精测读数的候选还不够
//   产出数时，再精测本波快档损失最小的一个。候选用完仍不够：按快档损失从小到大补测到够数。
import type { z } from "@erp4/sdk";
import { judgePrecise, type Loss, lossOf, notesOf, type ResolvedSpec } from "../../shared/index.ts";
import type { LevelBuildResult, LevelMeasureResult } from "../job-schemas.ts";

export type BuildRecord = z.output<typeof LevelBuildResult>;
export type BuiltRecord = Extract<BuildRecord, { status: "BUILT" }>;
export type Measurement = z.output<typeof LevelMeasureResult>;

/** 精测有读数（SOLVED）。 */
export type MeasuredRecord = Measurement & { readonly readings: NonNullable<Measurement["readings"]> };

export const isBuilt = (b: BuildRecord): b is BuiltRecord => b.status === "BUILT";
export const hasReadings = (m: Measurement): m is MeasuredRecord => m.status === "SOLVED" && m.readings !== null;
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
 * 原因（中文）。没有精测读数时无从复核，为空；这样的候选另按「不可挑」处理（Q10-5，`pickable`）。
 */
export function preciseViolations(measurement: Measurement, spec: ResolvedSpec): string[] {
  if (!hasReadings(measurement)) return [];
  const proof = measurement.dock_proof;
  return notesOf(
    judgePrecise(spec, {
      blindSteps: measurement.readings.blind_steps,
      dockPressure: measurement.readings.dock_pressure,
      dockProof: proof === undefined ? null : { docks: proof.docks, status: proof.status, nodes: proof.nodes },
    }),
  );
}

/** 精测可用：有读数且精测复核不违反硬约束。 */
export const usableMeasurement = (m: Measurement, spec: ResolvedSpec): m is MeasuredRecord =>
  hasReadings(m) && preciseViolations(m, spec).length === 0;

/** 有精测读数且精测复核不违反硬约束的候选数。 */
export const usableMeasurements = (measurements: ReadonlyMap<number, Measurement>, spec: ResolvedSpec): number =>
  [...measurements.values()].filter((m) => usableMeasurement(m, spec)).length;

/**
 * 精测胜率到目标点的损失。命中 = 精测胜率落在难度模型档位区间 [lo, hi] 内（RS-08 §3：目标点 ± ε 要求快档与精测的
 * 估计误差都小于 ε，太严；目标点只负责同档内的多样性与排序）。
 */
export function preciseLoss(measurement: MeasuredRecord, target: number, spec: ResolvedSpec): Loss {
  const { wins, games } = measurement.readings.l2;
  const rate = wins / games;
  const [lo, hi] = spec.difficulty.interval;
  return { ...lossOf(rate, target, spec.difficulty), hit: rate >= lo && rate <= hi };
}

/** 可挑的候选：构造成功、不违反硬约束、精测有读数且复核通过（Q10-5）。 */
export interface Ranked {
  readonly build: BuiltRecord;
  readonly measurement: MeasuredRecord;
  /** 精测损失（排序用）。 */
  readonly precise: Loss;
  readonly hit: boolean;
}

export function rankCandidates(
  builds: readonly BuildRecord[],
  measurements: ReadonlyMap<number, Measurement>,
  target: number,
  spec: ResolvedSpec,
): Ranked[] {
  const ranked: Ranked[] = [];
  for (const build of builds.filter(eligible)) {
    const measurement = measurements.get(build.index);
    if (measurement === undefined || !usableMeasurement(measurement, spec)) continue;
    const precise = preciseLoss(measurement, target, spec);
    ranked.push({ build, measurement, precise, hit: precise.hit });
  }
  return ranked.sort(
    (a, b) => Number(b.hit) - Number(a.hit) || a.precise.loss - b.precise.loss || a.build.index - b.build.index,
  );
}

/** 构造成功、不违反硬约束、但精测没有读数的候选（不可挑的原因只是缺读数）。 */
export const missingReadings = (builds: readonly BuildRecord[], measurements: ReadonlyMap<number, Measurement>) =>
  builds.filter((b): b is BuiltRecord => {
    const m = measurements.get(b.index);
    return eligible(b) && m !== undefined && !hasReadings(m);
  });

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
