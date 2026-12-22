// 已混音的声音可按册位声明设计响度，未指定时使用类型目标。容差和规范 WAV 检查保持一致。
import { type Condition, defineSlotSpec, z } from "@erp4/sdk";
import { AUDIO_TARGET_OF, AUDIO_TOKENS } from "./tokens.ts";

const AudioSpec = z.strictObject({
  type: z.enum(["SFX", "MUSIC"]),
  loop: z.boolean(),
  mix_lufs: z.number().min(-40).max(-1).optional(),
  max_duration_ms: z.int().min(1).optional(),
});

export const AUDIO_SLOT_SPEC = defineSlotSpec({
  schema: AudioSpec,
  conditions: (spec): Condition[] => {
    const target = spec.mix_lufs ?? AUDIO_TOKENS[AUDIO_TARGET_OF[spec.type]].target_lufs;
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
