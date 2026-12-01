// 精测的选择与挑选（B2-0010 §2 ②–③，R32）：纯函数。
//   命中按精测 L2 胜率是否落在规格闭区间判定。到目标点的损失用于搜索与排序。
//   硬约束精测复核（R41）：规格设了 `blind_max` 时盲发步数（首选获胜线）超上限，设了 `dock_slack_min` 时车位压力全值
//   超过 5 − 余量（未知也算违反，无从证明满足），记为违反硬约束，该候选不参与挑选、不算「有精测读数」。
//   排序键：(命中, 有精测读数, 到目标点的损失, 候选序号)；损失有精测读数时用精测，否则用快档交出的可靠损失（加测过用
//   加测）。只排构造成功（BUILT）且不违反硬约束（构造时与精测复核）的候选。
//   每波精测：本波快档到达目标点（加测确认 L₁₉₂ = 0）的候选全部精测；本波一个都没到、且累计有精测读数的候选还不够
//   产出数时，再精测本波快档损失最小的一个。候选用完仍不够：按快档损失从小到大补测到够数。
import type { z } from "@erp4/sdk";
import { DOCKS, type Loss, lossOf, type ResolvedSpec, type Targets } from "../../shared/index.ts";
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

/** 精测复核硬约束（R41）：违反的条目（中文），没有精测读数时为空。 */
export function preciseViolations(measurement: Measurement, spec: ResolvedSpec): string[] {
  if (measurement.status !== "SOLVED" || measurement.readings === null) return [];
  const r = measurement.readings;
  const out: string[] = [];
  if (spec.blindMax !== null) {
    if (r.blind_steps === null) out.push(`盲发步数未知，无法确认 ≤ blind_max ${spec.blindMax}`);
    else if (r.blind_steps > spec.blindMax) out.push(`盲发步数 ${r.blind_steps} > blind_max ${spec.blindMax}`);
  }
  if (spec.dockSlackMin !== null) {
    const most = DOCKS - spec.dockSlackMin;
    if (r.dock_pressure === null) {
      if (!hasDockProof(measurement, most)) {
        const proof = measurement.dock_proof;
        const reason =
          proof?.docks === most && proof.status === "INFEASIBLE"
            ? `${most} 个车位已证不可解`
            : proof?.docks === most && proof.status === "BUDGET_EXHAUSTED"
              ? `单点复核用完 ${proof.nodes} 节点`
              : "缺少对应规格的单点证明";
        out.push(`车位压力未知，无法确认 ≤ ${most}（dock_slack_min ${spec.dockSlackMin}）：${reason}`);
      }
    } else if (r.dock_pressure > most)
      out.push(`车位压力 ${r.dock_pressure} > ${most}（dock_slack_min ${spec.dockSlackMin}）`);
  }
  return out;
}

/** 有精测读数且精测复核不违反硬约束的候选数。 */
export const usableMeasurements = (measurements: ReadonlyMap<number, Measurement>, spec: ResolvedSpec): number =>
  [...measurements.values()].filter((m) => m.status === "SOLVED" && preciseViolations(m, spec).length === 0).length;

/**
 * 精测 L2 胜率到目标点的损失；精测不是 SOLVED 时为 null（没有读数）。命中 = 精测 L2 落在规格区间 [lo, hi] 内（RS-08 §3：
 * 目标点 ± ε 要求快档与精测的估计误差都小于 ε，太严；目标点只负责同档内的多样性与排序）。
 */
export function preciseLoss(measurement: Measurement, targets: Targets, spec: ResolvedSpec): Loss | null {
  if (measurement.status !== "SOLVED" || measurement.readings === null) return null;
  const { wins, games } = measurement.readings.l2;
  const rate = wins / games;
  const [lo, hi] = spec.target;
  return { ...lossOf(rate, targets.l2_win_rate, spec), hit: rate >= lo && rate <= hi };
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
  requirePrecise = false,
): Ranked[] {
  return builds
    .filter(eligible)
    .filter((build) => {
      const m = measurements.get(build.index);
      return m === undefined || preciseViolations(m, spec).length === 0;
    })
    .map((build): Ranked => {
      const measurement = measurements.get(build.index) ?? null;
      const precise = measurement === null ? null : preciseLoss(measurement, targets, spec);
      return {
        build,
        measurement,
        precise,
        loss: precise?.loss ?? build.loss,
        hit: precise?.hit === true,
      };
    })
    .filter((candidate) => !requirePrecise || candidate.precise !== null)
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
