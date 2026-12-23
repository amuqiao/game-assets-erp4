// 准入时的两次抽取（R30、R32、R44，B2-0008 §3、§5）：都只抽一次、全部候选共用；结果写进属性与报告。
//   N：默认不降不合（R44）——规格没给颜色区间时 N = 画作原件颜色数（原件已在尺寸区间内，由画作准入保证）；规格写了
//      区间才在「规格颜色区间 ∩ [尺寸下限, 画作实际颜色数]」内均匀取整数（子流 `n`）并合并到 N。交集为空 → 不可准入
//      （`PIXEL_BUS_ARTWORK_NOT_ADMITTED`，只能往下合并、不能补色，R28）。
//   目标点：所选难度区间（取自难度模型） [lo, hi] 内，在 [lo + ε, hi − ε] 均匀抽 0.01 的整数倍（子流 `target:l2_win_rate`，
//      名字固定、不随模型变，B2-0008 §5）；lo = hi 即 t = lo。目标点离区间边界至少 ε。
import { sizePreset } from "../sizes.ts";
import { STREAMS } from "./streams.ts";
import type { Interval, ResolvedDifficulty, ResolvedSpec } from "./types.ts";

export type DrawN =
  | { readonly ok: true; readonly n: number; readonly range: Interval }
  | { readonly ok: false; readonly range: Interval; readonly detail: string };

/** 由根种子取 N。`artworkColors` 是画作原件的实际颜色数。 */
export function drawN(spec: ResolvedSpec, artworkColors: number, root: bigint): DrawN {
  const lower = sizePreset(spec.size).colors.min;
  if (spec.colors === null) {
    if (artworkColors < lower)
      return {
        ok: false,
        range: [lower, artworkColors],
        detail: `画作 ${artworkColors} 色，低于该尺寸的颜色下限 ${lower}（只能往下合并、不能补色）`,
      };
    return { ok: true, n: artworkColors, range: [artworkColors, artworkColors] };
  }
  const wanted: Interval = spec.colors;
  const lo = Math.max(wanted[0], lower);
  const hi = Math.min(wanted[1], artworkColors);
  if (lo > hi) {
    const detail =
      artworkColors < lo
        ? `画作 ${artworkColors} 色，规格要求至少 ${lo} 色（只能往下合并、不能补色）`
        : `规格颜色区间 ${wanted[0]}–${wanted[1]} 与尺寸下限 ${lower}、画作 ${artworkColors} 色没有交集`;
    return { ok: false, range: [lo, hi], detail };
  }
  const rng = STREAMS.n(root);
  return { ok: true, n: lo + rng.below(hi - lo + 1), range: [lo, hi] };
}

/** 由根种子在难度区间 [lo + ε, hi − ε] 内抽目标点（0.01 的整数倍）；lo = hi 即 t = lo。 */
export function drawTarget(difficulty: Pick<ResolvedDifficulty, "interval" | "tolerance">, root: bigint): number {
  const [lo, hi] = difficulty.interval;
  if (lo === hi) return lo;
  const from = Math.ceil(Math.round((lo + difficulty.tolerance) * 1e6) / 1e4);
  const to = Math.floor(Math.round((hi - difficulty.tolerance) * 1e6) / 1e4);
  if (from > to)
    throw new RangeError(`target interval [${lo}, ${hi}] is narrower than 2ε = ${2 * difficulty.tolerance}`);
  return (from + STREAMS.target(root).below(to - from + 1)) / 100;
}
