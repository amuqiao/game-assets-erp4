// 准入时的两次抽取（R30、R32，B2-0008 §3、§5）：都只抽一次、全部候选共用；结果写进属性与报告。
//   N：在「规格颜色区间 ∩ [尺寸下限, 画作实际颜色数]」内均匀取整数（子流 `n`）；规格没给区间时取 [尺寸下限,
//      画作实际颜色数]。交集为空 → 不可准入（`BEAD_BUS2_ARTWORK_NOT_ADMITTED`，只能往下合并、不能补色，R28）。
//   目标点：对规格 `targets` 的每个指标 m 在 [lo, hi] 内均匀抽（子流 `target:<m>`）；车位压力、关键步数抽整数；
//      安全占比抽千分位整数（[⌈1000·lo⌉, ⌊1000·hi⌋]）再 ÷ 1000；lo = hi 即 t = lo。
import { sizePreset } from "../sizes.ts";
import { STREAMS } from "./streams.ts";
import { type Interval, METRICS, type ResolvedSpec, type Targets } from "./types.ts";

export type DrawN =
  | { readonly ok: true; readonly n: number; readonly range: Interval }
  | { readonly ok: false; readonly range: Interval; readonly detail: string };

/** 由根种子取 N。`artworkColors` 是画作原件的实际颜色数。 */
export function drawN(spec: ResolvedSpec, artworkColors: number, root: bigint): DrawN {
  const lower = sizePreset(spec.size).colors.min;
  const wanted: Interval = spec.colors ?? [lower, artworkColors];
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

/** 由根种子在每个目标区间内抽目标点。 */
export function drawTargets(spec: ResolvedSpec, root: bigint): Targets {
  const out: { -readonly [M in keyof Targets]: number } = {};
  for (const m of METRICS) {
    const range = spec.targets[m];
    if (range === undefined) continue;
    const rng = STREAMS.target(root, m);
    if (m === "safe_share") {
      const lo = Math.ceil(range[0] * 1000 - 1e-9);
      const hi = Math.floor(range[1] * 1000 + 1e-9);
      if (lo > hi) throw new RangeError(`safe_share interval ${range[0]}–${range[1]} holds no thousandth`);
      out[m] = (lo + rng.below(hi - lo + 1)) / 1000;
    } else {
      out[m] = range[0] + rng.below(range[1] - range[0] + 1);
    }
  }
  return out;
}
