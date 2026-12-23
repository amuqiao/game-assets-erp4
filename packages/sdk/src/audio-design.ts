import { createHash } from "node:crypto";
import { z } from "zod";
import type { AssetContract } from "./asset-contract.ts";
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
        requirements: notes,
        avoid: notes,
        acceptance: notes,
        variant: z.strictObject({ family: label, order: z.int().positive() }).optional(),
      }),
    )
    .min(1),
});
export type AudioDesign = z.output<typeof AudioDesignSchema>;

// 只登记直出声音。变体族的播放规则由游戏负责，平台仅检查顺序完整性。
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
      ["channels", "type", "loop", "max_duration_ms", "mix_lufs"].some((field) => slot.spec[field] === undefined)
    )
      throw Error("Invalid audio binding: " + key);
  }
  const families = new Map<string, number[]>();
  for (const { variant } of parsed.cues) {
    if (variant) families.set(variant.family, [...(families.get(variant.family) ?? []), variant.order]);
  }
  for (const [family, orders] of families) {
    if (orders.sort((a, b) => a - b).some((v, i) => v !== i + 1)) throw Error("Invalid audio variant order: " + family);
  }
}

export function audioActivation(design: AudioDesign, contract: AssetContract): string {
  return createHash("sha256")
    .update(canonicalJson({ design, contract: contract.digest }))
    .digest("hex");
}
