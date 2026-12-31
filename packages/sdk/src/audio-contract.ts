// 游戏的音频产品声明复用同一份母带条件，内容用途、动作和播放策略由游戏补充。
import { z } from "zod";
import type { Condition } from "./products.ts";
export const AudioSlotSpec = z.strictObject({
  target_slot: z.string().min(1).optional(),
  channels: z.union([z.literal(1), z.literal(2)]).optional(),
  type: z.enum(["SFX", "MUSIC"]),
  loop: z.boolean(),
  mix_lufs: z.number().min(-40).max(-1).optional(),
  max_duration_ms: z.int().min(1).optional(),
});

export const AUDIO_LOOP_LIMITS = Object.freeze({ jump: 0.08, level_db: 3 });

export const AudioDeliverySpec = AudioSlotSpec.required({ target_slot: true, channels: true, mix_lufs: true });
export function audioSlotConditions(
  spec: z.output<typeof AudioSlotSpec>,
  limits: { target: number; tolerance: number; peak: number },
): Condition[] {
  const { tolerance, peak } = limits;
  const target = spec.mix_lufs ?? limits.target;
  return [
    { attribute: "type", op: "EQ", value: spec.type },
    { attribute: "canonical", op: "EQ", value: true },
    { attribute: "loudness_lufs", op: "RANGE", value: { min: target - tolerance, max: target + tolerance } },
    spec.target_slot === undefined
      ? { attribute: "target_slot", op: "EXISTS" }
      : { attribute: "target_slot", op: "EQ", value: spec.target_slot },
    ...(spec.channels === undefined ? [] : [{ attribute: "channels", op: "EQ" as const, value: spec.channels }]),
    {
      attribute: "true_peak_db",
      op: "RANGE",
      value: { max: peak },
    },
    ...(spec.loop
      ? [
          { attribute: "loopable", op: "EQ" as const, value: true },
          { attribute: "seam_jump", op: "RANGE" as const, value: { max: AUDIO_LOOP_LIMITS.jump } },
          { attribute: "seam_level_db", op: "RANGE" as const, value: { max: AUDIO_LOOP_LIMITS.level_db } },
        ]
      : spec.target_slot === undefined
        ? []
        : [{ attribute: "loopable", op: "EQ" as const, value: false }]),
    ...(spec.max_duration_ms === undefined
      ? []
      : [{ attribute: "duration_ms", op: "RANGE" as const, value: { max: spec.max_duration_ms } }]),
  ];
}
