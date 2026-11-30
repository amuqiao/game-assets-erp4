// 损失、缺口与步长（B2-0008 §5、B2-0007 §4）。
//   d_m = max(0, |v − t_m| − τ_m) / s_m；L = Σ w_m · d_m；命中 ⇔ L = 0。
//   方向：车位压力、关键步数 v > t 偏难；安全占比越高越易，v > t 偏易（实现按指标语义给方向）。
//   精测时 v 未知：d_m = 该指标可能的最大偏差 + 1（只用于候选排序，不作为命中依据）；快档时 v 未知：不计损失，
//   该步撤回（返回 null）。
//   缺口 g = min(1, L ÷ L_base)，L_base = 0 时为 0（基础关已命中，不加难）；步长 k = clamp(⌈g · k_max⌉, 1, k_max)。
import { METRIC_DOMAIN } from "./check.ts";
import { METRICS, type Metric, type ResolvedSpec, type Targets } from "./types.ts";

export type MetricValues = { readonly [M in Metric]: number | null };

export type Direction = "on" | "easy" | "hard" | "unknown";

export interface LossTerm {
  readonly metric: Metric;
  readonly value: number | null;
  readonly target: number;
  /** 归一距离 d_m（未加权）。 */
  readonly distance: number;
  readonly direction: Direction;
}

export interface Loss {
  /** 加权损失 L；快档有未知时为 null。 */
  readonly loss: number | null;
  readonly terms: readonly LossTerm[];
  /** 命中：全部指标已知且 L = 0。 */
  readonly hit: boolean;
}

/** 浮点比较的余量：安全占比是有理数，|v − t| − τ 在边界上可能差一个舍入。 */
const EPS = 1e-9;

/**
 * 到目标点的损失。`mode` 为 `quick` 时任一指标未知返回 `loss: null`；`precise` 时未知按最大偏差 + 1 计。`cars` 是
 * 关键步数的上界（车数），用于精测未知时的最大偏差。
 */
export function lossOf(
  values: MetricValues,
  targets: Targets,
  spec: ResolvedSpec,
  mode: "quick" | "precise",
  cars: number,
): Loss {
  const terms: LossTerm[] = [];
  let loss = 0;
  let unknown = false;
  for (const m of METRICS) {
    const t = targets[m];
    if (t === undefined) continue;
    const v = values[m];
    const tau = spec.tolerance[m];
    const s = spec.scales[m];
    let distance: number;
    let direction: Direction;
    if (v === null) {
      unknown = true;
      const domain = METRIC_DOMAIN[m];
      const top = m === "critical" ? cars : domain.max;
      distance = Math.max(0, Math.max(t - domain.min, top - t) - tau) / s + 1;
      direction = "unknown";
    } else {
      const over = Math.abs(v - t) - tau;
      distance = over > EPS ? over / s : 0;
      const higher = v > t;
      direction = distance === 0 ? "on" : higher === (m === "safe_share") ? "easy" : "hard";
    }
    terms.push({ metric: m, value: v, target: t, distance, direction });
    loss += spec.weights[m] * distance;
  }
  if (unknown && mode === "quick") return { loss: null, terms, hit: false };
  // 去掉浮点累加的尾差（1e-9 以下），让「持平」与「命中」的比较稳定。
  const rounded = Math.round(loss * 1e9) / 1e9;
  return { loss: rounded, terms, hit: !unknown && rounded === 0 };
}

/** 总缺口 g = min(1, L ÷ L_base)；L_base = 0 为 0。 */
export const gapOf = (loss: number, baseLoss: number): number => (baseLoss <= 0 ? 0 : Math.min(1, loss / baseLoss));

/** 步长 k = clamp(⌈g · k_max⌉, 1, k_max)。 */
export function stepSize(gap: number, kMax: number): number {
  if (!Number.isSafeInteger(kMax) || kMax < 1) throw new RangeError(`k_max must be ≥ 1, got ${kMax}`);
  return Math.min(kMax, Math.max(1, Math.ceil(gap * kMax)));
}

/** 指标该往哪边推：+1 = 要更难，−1 = 要更易，0 = 已到。 */
export const pushOf = (term: LossTerm): number => (term.direction === "easy" ? 1 : term.direction === "hard" ? -1 : 0);
