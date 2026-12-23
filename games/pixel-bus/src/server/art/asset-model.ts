// 素材评估（B2-0017 §4）的共用口径：角色、背景各有一组读数与区间（带版本的可调常量，改区间即版本 +1）；越出区间的量
// ÷ 该项尺度之和是损失，都在区间内即合格。同画面模型的判法，只是读数不同。
export interface AssetModel<K extends string> {
  readonly key: string;
  readonly version: number;
  readonly intervals: Readonly<Record<K, readonly [number, number]>>;
  readonly scale: Readonly<Record<K, number>>;
}

export interface AssetAssessment<K extends string> {
  readonly values: Readonly<Record<K, number>>;
  readonly gaps: Readonly<Record<K, number>>;
  readonly loss: number;
  readonly hit: boolean;
}

/** 按区间判：越界量 ÷ 尺度之和；都在区间内即合格。 */
export function assessByIntervals<K extends string>(
  model: AssetModel<K>,
  keys: readonly K[],
  values: Readonly<Record<K, number>>,
): AssetAssessment<K> {
  const gaps = Object.fromEntries(
    keys.map((k) => {
      const [lo, hi] = model.intervals[k];
      return [k, Math.max(0, lo - values[k], values[k] - hi) / model.scale[k]];
    }),
  ) as Record<K, number>;
  const raw = keys.reduce((s, k) => s + gaps[k], 0);
  return { values, gaps, loss: Math.round(raw * 100) / 100, hit: raw === 0 };
}
