// 已混音的声音可按册位声明设计响度，未指定时使用类型目标。容差和规范 WAV 检查保持一致。
import { type Condition, defineSlotSpec, z } from "@erp4/sdk";
import { formalContentConditions } from "../content-usage.ts";
import definition from "../export/contract.json" with { type: "json" };
import { AUDIO_TARGET_OF, AUDIO_TOKENS } from "./tokens.ts";

export const AudioSpec = z.strictObject({
  target_slot: z.string().min(1).optional(),
  channels: z.union([z.literal(1), z.literal(2)]).optional(),
  type: z.enum(["SFX", "MUSIC"]),
  loop: z.boolean(),
  mix_lufs: z.number().min(-40).max(-1).optional(),
  max_duration_ms: z.int().min(1).optional(),
});

// 通用生产册允许宽松筛选，正式合同装配必须完整声明用途和声道。
for (const entry of definition.slots.filter((s) => s.product_id === "audio")) {
  const spec = AudioSpec.parse(entry.spec);
  if (spec.target_slot !== entry.name || spec.channels === undefined)
    throw new Error(`formal audio position ${entry.name} must declare its exact target and channels`);
}

export const AUDIO_LOOP_LIMITS = Object.freeze({ jump: 0.08, level_db: 3 });

/** 未登记的位置可用于独立制作，正式位置只能使用声明的声音类型。 */
export function targetAudioSpec(type: string, key: string | undefined) {
  const entry = definition.slots.find((s) => s.product_id === "audio" && s.name === key);
  if (!entry) return undefined;
  const spec = AudioSpec.parse(entry.spec);
  if (spec.type !== type) throw new RangeError(`audio target ${key} requires type ${spec.type}, received ${type}`);
  return spec;
}

export const AUDIO_SLOT_SPEC = defineSlotSpec({
  schema: AudioSpec,
  conditions: (spec): Condition[] => {
    const target = spec.mix_lufs ?? AUDIO_TOKENS[AUDIO_TARGET_OF[spec.type]].target_lufs;
    const tolerance = AUDIO_TOKENS.loudness_tolerance_lu;
    return [
      ...formalContentConditions,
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
        value: { max: AUDIO_TOKENS[AUDIO_TARGET_OF[spec.type]].true_peak_ceiling_db },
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
  },
});
