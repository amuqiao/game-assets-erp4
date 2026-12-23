import { expect, test } from "vitest";
import { AUDIO_SLOT_SPEC } from "../../src/server/audio/slot-spec.ts";

test("authored mix levels shift the acceptance window without widening it", () => {
  const base = { type: "SFX", loop: false, target_slot: "sfx.example", channels: 1 } as const;
  const read = (settings: unknown) => AUDIO_SLOT_SPEC.conditions(AUDIO_SLOT_SPEC.schema.parse(settings));
  const original = read(base);
  expect(original).toContainEqual({ attribute: "loudness_lufs", op: "RANGE", value: { min: -15, max: -13 } });
  const mixed = read({ ...base, mix_lufs: -23 });
  expect(mixed).toEqual(
    original.map((c) => (c.attribute === "loudness_lufs" ? { ...c, value: { min: -24, max: -22 } } : c)),
  );
  for (const mix_lufs of [-100, 0, 1, Number.NaN]) expect(() => read({ ...base, mix_lufs })).toThrow();
});
