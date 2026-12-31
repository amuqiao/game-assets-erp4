import { createHash } from "node:crypto";
import { z } from "zod";
import type { AssetContract } from "./asset-contract.ts";
import { AudioDeliverySpec } from "./audio-contract.ts";
import { canonicalJson } from "./canonical-json.ts";

const label = z.string().regex(/\S/u);
const notes = z
  .array(label)
  .min(1)
  .refine((a) => new Set(a).size === a.length);
export const AudioDesignSchema = z.strictObject({
  schema_version: z.literal(1),
  game_id: label,
  contract_id: label,
  revision: z.int().positive(),
  intent: label,
  cues: z
    .array(
      z.strictObject({
        key: label,
        name: label,
        group: label,
        trigger: label,
        purpose: label,
        recommended_max_duration_ms: z.int().positive().optional(),
        requirements: notes,
        avoid: notes,
        acceptance: notes,
      }),
    )
    .min(1),
});
export type AudioDesign = z.output<typeof AudioDesignSchema>;

// 每个声音动作对应一个直出位置。重复触发与混音策略由游戏负责。
export function checkAudioDesign(game: string, design: AudioDesign, contracts: readonly AssetContract[]) {
  const parsed = AudioDesignSchema.parse(design);
  const matching = contracts.filter((c) => c.definition.id === parsed.contract_id);
  const spec = matching[0]?.definition;
  if (game !== parsed.game_id || matching.length !== 1 || !spec || spec.game_id !== game)
    throw Error("Audio design requires one matching game contract");
  const keys = new Set(parsed.cues.map((c) => c.key));
  const audio = spec.slots.filter((s) => s.product_id === "audio");
  const selected = spec.selections.filter((s) => s.product_id === "audio");
  if (keys.size !== parsed.cues.length || keys.size !== audio.length || keys.size !== selected.length)
    throw Error("Audio cue coverage differs from delivery contract");
  for (const key of keys) {
    const slot = audio.find((s) => s.name === key);
    const position = selected.find((s) => s.position === key);
    if (
      slot?.spec.target_slot !== key ||
      position?.outputs.main !== key ||
      !AudioDeliverySpec.safeParse(slot.spec).success
    )
      throw Error("Invalid audio binding: " + key);
  }
}

export function audioActivation(design: AudioDesign, contract: AssetContract): string {
  return createHash("sha256")
    .update(canonicalJson({ design, contract: contract.digest }))
    .digest("hex");
}
