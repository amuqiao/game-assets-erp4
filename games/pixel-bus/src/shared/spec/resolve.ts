// 规格解析到某个预设尺寸（B2-0008 §3）：`by_size` 按叶子键整体替换（`structure.seat_cap`、`structure.colors`、
// `structure.dock_slack_min`、`structure.mechanisms`、`difficulty.tier`；同一键内的子项不合并），再补默认值：Smax 取预设默认、列数按尺寸固定；
// 难度区间、容差 ε 与尺度 s 取自骨架按名取出的难度尺子。调用前须先过 `checkSpec`。

import { MECHANISM_KINDS, type MechanismKind } from "../core/rules/mechanisms.ts";
import type { DifficultyRuler } from "../difficulty/index.ts";
import { type SizeKey, sizePreset } from "../sizes.ts";
import type { MechanismsSpec, ResolvedMechanisms, ResolvedSpec, SpecInput } from "./types.ts";

/** 权重补成各 1 的缺省（规格摘要与摆放共用）。 */
export function resolveMechanisms(m: MechanismsSpec): ResolvedMechanisms {
  if (m === null || "teach" in m) return m;
  const weights = Object.fromEntries(MECHANISM_KINDS.map((k) => [k, m.weights?.[k] ?? 1])) as Record<
    MechanismKind,
    number
  >;
  return { density: m.density, weights };
}

export function resolveSpec(spec: SpecInput, size: SizeKey, ruler: DifficultyRuler): ResolvedSpec {
  const preset = sizePreset(size);
  const override = spec.by_size?.[size];
  const pick = <T>(own: T | undefined, base: T): T => (own !== undefined ? own : base);
  const seatCap = pick(override?.structure?.seat_cap, spec.structure.seat_cap);
  if (ruler.key !== spec.difficulty.model)
    throw new RangeError(`resolveSpec got ruler ${ruler.key} for model ${spec.difficulty.model}`);
  const tier = override?.difficulty?.tier ?? spec.difficulty.tier;
  const interval = ruler.meta.tiers[tier];
  if (interval === undefined) throw new RangeError(`difficulty ruler ${ruler.key} has no tier ${tier}`);
  return {
    key: spec.key,
    title: spec.title,
    size,
    difficulty: {
      model: ruler.key,
      version: ruler.version,
      title: ruler.title,
      tier,
      interval,
      tolerance: ruler.meta.tolerance,
      scale: ruler.meta.scale,
    },
    seatCap: seatCap ?? preset.seatCap,
    columns: preset.columns,
    colors: pick(override?.structure?.colors, spec.structure.colors) ?? null,
    steps: spec.structure.steps ?? null,
    blindMax: spec.structure.blind_max,
    dockSlackMin: pick(override?.structure?.dock_slack_min, spec.structure.dock_slack_min),
    mechanisms: resolveMechanisms(pick(override?.structure?.mechanisms, spec.structure.mechanisms)),
    tunnelLength: spec.structure.tunnel_length ?? null,
  };
}
