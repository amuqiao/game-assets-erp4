// 规格解析到某个预设尺寸（B2-0008 §3、§5）：`by_size` 按叶子键整体替换（`structure.seat_cap`、`structure.colors`、
// `structure.dock_slack_min`、`targets.l2_win_rate`、`tolerance.l2_win_rate`；同一键内的子项不合并），再补默认值：Smax
// 取预设默认、列数按尺寸固定、`layout` 缺省 `peel_round_robin`、容差 ε 默认 0.05、尺度 s 固定 0.1。调用前须先过
// `checkSpec`。
import { DEFAULT_LAYOUT } from "../layouts/registry.ts";
import { type SizeKey, sizePreset } from "../sizes.ts";
import type { ResolvedSpec, SpecInput } from "./types.ts";

/** 容差 ε 的默认值（暂定，≈ 精测 512 局在 p = 0.5 时的 2 SE，B2-0008 §5）。 */
export const DEFAULT_TOLERANCE = 0.05;
/** 容差的上限（B2-0008 §3 M3）。 */
export const TOLERANCE_MAX = 0.2;
/** 尺度 s（暂定，B2-0008 §5）。 */
export const LOSS_SCALE = 0.1;

export function resolveSpec(spec: SpecInput, size: SizeKey): ResolvedSpec {
  const preset = sizePreset(size);
  const override = spec.by_size?.[size];
  const pick = <T>(own: T | undefined, base: T): T => (own !== undefined ? own : base);
  const seatCap = pick(override?.structure?.seat_cap, spec.structure.seat_cap);
  return {
    key: spec.key,
    title: spec.title,
    size,
    seatCap: seatCap ?? preset.seatCap,
    columns: preset.columns,
    colors: pick(override?.structure?.colors, spec.structure.colors) ?? null,
    layout: spec.structure.layout ?? DEFAULT_LAYOUT,
    blindMax: spec.structure.blind_max,
    dockSlackMin: pick(override?.structure?.dock_slack_min, spec.structure.dock_slack_min),
    mechanisms: spec.structure.mechanisms,
    mechanismUse: spec.structure.mechanism_use,
    onUnreachable: spec.on_unreachable,
    target: override?.targets?.l2_win_rate ?? spec.targets.l2_win_rate,
    tolerance: override?.tolerance?.l2_win_rate ?? spec.tolerance?.l2_win_rate ?? DEFAULT_TOLERANCE,
    scale: LOSS_SCALE,
  };
}
