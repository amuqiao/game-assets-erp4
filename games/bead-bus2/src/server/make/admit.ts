// 出关步骤①准入派生（B2-0006 §2 ①）：目标档位核对 → 读画作 PNG → 按关序的曲线行再准入 → 可行车数 T* → 每个 T 一支车队。
// 纯函数：只做组合计算，不搜索；可解性在每个候选里精确判定（search 子 Job）。
import { type CurveRowSpec, rowTier, rowTitle } from "../../shared/curve.ts";
import { feasibleCars } from "../../shared/derive.ts";
import { beadCounts, deriveFleet } from "../../shared/fleet.ts";
import type { CarSpec } from "../../shared/rules/board.ts";
import { TIERS } from "../../shared/tiers.ts";
import { admissionChecks, failedChecks, gridStats } from "../art/admission.ts";
import { artworkGridOf, readArtworkPng } from "../art/artwork-file.ts";

export type ArtworkGridValue = ReturnType<typeof artworkGridOf>;

/** 准入派生的结果：search 子 Job 的参数由它组成（网格约 1–2 KB，子 Job 不读来源件）。 */
export interface Admission {
  readonly artwork: ArtworkGridValue;
  /** 可行车数区间 T* 内每个车数一支车队，按车数升序。 */
  readonly fleets: CarSpec[][];
}

export type AdmitOutcome =
  | { readonly ok: true; readonly admission: Admission }
  | { readonly ok: false; readonly code: "BEAD_BUS2_ARTWORK_NOT_ADMITTED"; readonly detail: string };

const tierTitle = (id: string): string => TIERS.find((t) => t.id === id)?.title ?? id;

/**
 * 目标档位与关序的曲线行不符时给出详情（给人看，中文），相符或没给时为 null。一批出关只出同一档（主 agent 裁决，
 * 3C）：批量的 `target_grade` 是整批参数，条目的行档位与它不符时在这里报错。
 */
export function targetGradeMismatch(target: unknown, position: number, row: CurveRowSpec): string | null {
  if (target === undefined || target === row.tier) return null;
  return `目标档位为 ${tierTitle(String(target))}（${String(target)}），第 ${position} 关的曲线行是 ${rowTitle(row)}`;
}

/** 读画作、按行再准入并派生车队；画作对该行不合格或不可派生时给出逐条详情。 */
export function admitArtwork(png: Uint8Array, row: CurveRowSpec): AdmitOutcome {
  const read = readArtworkPng(png);
  if ("problems" in read)
    return { ok: false, code: "BEAD_BUS2_ARTWORK_NOT_ADMITTED", detail: read.problems.join("；") };
  const failed = failedChecks(admissionChecks(read.grid, row));
  if (failed.length > 0)
    return {
      ok: false,
      code: "BEAD_BUS2_ARTWORK_NOT_ADMITTED",
      detail: `对曲线行 ${rowTitle(row)}：${failed.join("；")}`,
    };
  const { seats } = rowTier(row);
  const feasible = feasibleCars(
    gridStats(read.grid).perColor.map((c) => c.beads),
    seats,
    row.cars,
  );
  // 准入的「可派生」一条已通过，可行车数区间必不为空；为空是两处判据不一致的缺陷。
  if (feasible.cars === null) throw new Error(`admit: row ${row.key} admitted an artwork with no feasible car count`);
  const counts = beadCounts(read.grid.rows);
  const fleets: CarSpec[][] = [];
  for (let cars = feasible.cars.min; cars <= feasible.cars.max; cars++) fleets.push(deriveFleet(counts, cars, seats));
  return { ok: true, admission: { artwork: artworkGridOf(read.grid), fleets } };
}
