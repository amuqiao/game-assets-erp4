// 规格解析到某个预设尺寸（B2-0008 §3、§5）：`by_size` 按叶子键整体替换（`structure.seat_cap`、`structure.colors`、
// `targets.<m>`、`tolerance.<m>`；同一键内的子项不合并），再补默认值：Smax 取预设默认、列数按尺寸固定、`layout`
// 缺省 `peel_round_robin`、容差默认（车位压力 0、关键步数 0、安全占比 0.05）、权重未写的为 1、尺度固定
// （车位压力 1、安全占比 0.1、关键步数 2）。调用前须先过 `checkSpec`。
import { DEFAULT_LAYOUT } from "../layouts/registry.ts";
import { type SizeKey, sizePreset } from "../sizes.ts";
import { METRICS, type Metric, type ResolvedSpec, type SpecInput } from "./types.ts";

/** 容差的默认值（暂定，B2-0008 §5）。 */
export const DEFAULT_TOLERANCE: { readonly [M in Metric]: number } = {
  dock_pressure: 0,
  safe_share: 0.05,
  critical: 0,
};
/** 尺度（暂定，B2-0008 §5）。 */
export const METRIC_SCALE: { readonly [M in Metric]: number } = { dock_pressure: 1, safe_share: 0.1, critical: 2 };

export function resolveSpec(spec: SpecInput, size: SizeKey): ResolvedSpec {
  const preset = sizePreset(size);
  const override = spec.by_size?.[size];
  const seatCap = override?.structure?.seat_cap !== undefined ? override.structure.seat_cap : spec.structure.seat_cap;
  const colors = override?.structure?.colors !== undefined ? override.structure.colors : spec.structure.colors;
  const targets = { ...spec.targets, ...override?.targets };
  const tolerance = Object.fromEntries(
    METRICS.map((m) => [m, override?.tolerance?.[m] ?? spec.tolerance?.[m] ?? DEFAULT_TOLERANCE[m]]),
  ) as { [M in Metric]: number };
  const weights = Object.fromEntries(METRICS.map((m) => [m, spec.weights?.[m] ?? 1])) as { [M in Metric]: number };
  return {
    key: spec.key,
    title: spec.title,
    size,
    seatCap: seatCap ?? preset.seatCap,
    columns: preset.columns,
    colors: colors ?? null,
    layout: spec.structure.layout ?? DEFAULT_LAYOUT,
    blindMax: spec.structure.blind_max,
    mechanisms: spec.structure.mechanisms,
    mechanismUse: spec.structure.mechanism_use,
    onUnreachable: spec.on_unreachable,
    targets,
    tolerance,
    weights,
    scales: METRIC_SCALE,
  };
}
