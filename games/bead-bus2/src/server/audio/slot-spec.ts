// 音频的槽规格（ADR-0042 §9、§10）：规格只给类型、是否循环与时长上限；响度的目标与容差来自 `audio-conform.json`，
// 所以 `conditions` 读令牌现算。能进交付包的件：类型相等、规范件、积分响度在目标 ± 容差内、有目标槽、要循环时可循环。
import { type Condition, defineSlotSpec, z } from "@erp4/sdk";
import { AUDIO_TARGET_OF, AUDIO_TOKENS } from "./tokens.ts";

const AudioSpec = z.strictObject({
  type: z.enum(["SFX", "MUSIC"]),
  loop: z.boolean(),
  max_duration_ms: z.int().min(1).optional(),
});

export const AUDIO_SLOT_SPEC = defineSlotSpec({
  schema: AudioSpec,
  conditions: (spec): Condition[] => {
    const target = AUDIO_TOKENS[AUDIO_TARGET_OF[spec.type]].target_lufs;
    const tolerance = AUDIO_TOKENS.loudness_tolerance_lu;
    return [
      { attribute: "type", op: "EQ", value: spec.type },
      { attribute: "canonical", op: "EQ", value: true },
      { attribute: "loudness_lufs", op: "RANGE", value: { min: target - tolerance, max: target + tolerance } },
      { attribute: "target_slot", op: "EXISTS" },
      ...(spec.loop ? [{ attribute: "loopable", op: "EQ" as const, value: true }] : []),
      ...(spec.max_duration_ms === undefined
        ? []
        : [{ attribute: "duration_ms", op: "RANGE" as const, value: { max: spec.max_duration_ms } }]),
    ];
  },
});
