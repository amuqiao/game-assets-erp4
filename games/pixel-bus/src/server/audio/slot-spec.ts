import { AudioSlotSpec, audioSlotConditions, defineSlotSpec } from "@erp4/sdk";
import { formalContentConditions } from "../content-usage.ts";
import definition from "../export/contract.json" with { type: "json" };
import { AUDIO_TARGET_OF, AUDIO_TOKENS } from "./tokens.ts";

/** 未登记的位置可用于独立制作，正式位置只能使用声明的声音类型。 */
export function targetAudioSpec(type: string, key: string | undefined) {
  const entry = definition.slots.find((s) => s.product_id === "audio" && s.name === key);
  if (!entry) return undefined;
  const spec = AudioSlotSpec.parse(entry.spec);
  if (spec.type !== type) throw new RangeError(`audio target ${key} requires type ${spec.type}, received ${type}`);
  return spec;
}

export const AUDIO_SLOT_SPEC = defineSlotSpec({
  schema: AudioSlotSpec,
  conditions: (spec) => {
    const preset = AUDIO_TOKENS[AUDIO_TARGET_OF[spec.type]];
    const tolerance = AUDIO_TOKENS.loudness_tolerance_lu;
    return [
      ...formalContentConditions,
      ...audioSlotConditions(spec, { target: preset.target_lufs, tolerance, peak: preset.true_peak_ceiling_db }),
    ];
  },
});
