// 规格解析到某个预设尺寸（B2-0008 §3）：`by_size` 按叶子键整体替换（`structure.seat_cap`、`structure.colors`、
// `structure.dock_slack_min`、`difficulty.tier`；同一键内的子项不合并），再补默认值：Smax 取预设默认、列数按尺寸固定；
// 档位区间、容差 ε 与尺度 s 取自难度模型。调用前须先过 `checkSpec`。
import { DIFFICULTY_MODELS } from "../difficulty/index.ts";
import { type SizeKey, sizePreset } from "../sizes.ts";
import type { ResolvedSpec, SpecInput } from "./types.ts";

export function resolveSpec(spec: SpecInput, size: SizeKey): ResolvedSpec {
  const preset = sizePreset(size);
  const override = spec.by_size?.[size];
  const pick = <T>(own: T | undefined, base: T): T => (own !== undefined ? own : base);
  const seatCap = pick(override?.structure?.seat_cap, spec.structure.seat_cap);
  const model = DIFFICULTY_MODELS.get(spec.difficulty.model);
  const tier = override?.difficulty?.tier ?? spec.difficulty.tier;
  const interval = model.tiers[tier];
  if (interval === undefined) throw new RangeError(`difficulty model ${model.key} has no tier ${tier}`);
  return {
    key: spec.key,
    title: spec.title,
    size,
    difficulty: {
      model: model.key,
      version: model.version,
      title: model.title,
      tier,
      interval,
      tolerance: model.tolerance,
      scale: model.scale,
    },
    seatCap: seatCap ?? preset.seatCap,
    columns: preset.columns,
    colors: pick(override?.structure?.colors, spec.structure.colors) ?? null,
    blindMax: spec.structure.blind_max,
    dockSlackMin: pick(override?.structure?.dock_slack_min, spec.structure.dock_slack_min),
    mechanisms: spec.structure.mechanisms,
    mechanismUse: spec.structure.mechanism_use,
    tunnelLength: spec.structure.tunnel_length ?? null,
    mechanismMax: spec.structure.mechanism_max ?? null,
  };
}
