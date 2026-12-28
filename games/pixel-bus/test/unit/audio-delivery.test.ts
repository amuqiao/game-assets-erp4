import { encodeWav, measureAudio } from "@erp4/sdk/audio";
import { runJob } from "@erp4/sdk/testing";
import { expect, test } from "vitest";
import { pixelBusGame } from "../../module.ts";
import { AUDIO_SLOT_SPEC, targetAudioSpec } from "../../src/server/audio/slot-spec.ts";

const read = (spec: unknown) => AUDIO_SLOT_SPEC.conditions(AUDIO_SLOT_SPEC.schema.parse(spec));

test("authored audio positions constrain the exact target, channels, peak and measured loop seam", () => {
  const base = { type: "SFX", loop: false, target_slot: "sfx.one", channels: 1 };
  expect(read(base)).toContainEqual({ attribute: "target_slot", op: "EQ", value: "sfx.one" });
  expect(read(base)).toContainEqual({ attribute: "channels", op: "EQ", value: 1 });
  expect(read(base).find((c) => c.attribute === "true_peak_db")).toMatchObject({ op: "RANGE" });
  expect(read(base)).toContainEqual({ attribute: "loopable", op: "EQ", value: false });
  const looped = read({ ...base, type: "MUSIC", loop: true, channels: 2 });
  for (const attribute of ["loopable", "seam_jump", "seam_level_db"]) {
    expect(looped.some((c) => c.attribute === attribute)).toBe(true);
  }
});

test("short feedback production uses its declared mix while an unregistered type stays generic", async () => {
  const profile = targetAudioSpec("SFX", "sfx.board");
  expect(profile).toBeDefined();
  expect(targetAudioSpec("SFX", "custom.feedback")).toBeUndefined();
  expect(() => targetAudioSpec("MUSIC", "sfx.board")).toThrow(/type/);
  const { output } = await runJob(pixelBusGame, "pixel_bus.audio_synthesize", {
    target_slot: "sfx.board",
    name: "测试上车",
    description: "短促反馈",
    category: "toys",
    recipe: {
      duration_seconds: 0.12,
      layers: [
        { source: "sine", frequency_hz: 520, frequency_end_hz: 780, attack_seconds: 0.003, decay_seconds: 0.06 },
      ],
      seed: 17,
    },
  });
  const bytes = output?.items[0]?.content.bytes;
  expect(bytes).toBeDefined();
  const r = measureAudio(bytes as Uint8Array);
  expect(Math.abs(r.loudness_lufs - (profile?.mix_lufs as number))).toBeLessThanOrEqual(1);
  expect(r.duration_ms).toBeLessThanOrEqual(profile?.max_duration_ms as number);
  expect(r.channels).toBe(1);
  expect(r.true_peak_db).toBeLessThanOrEqual(-1);
});

test("looped formal music is normalized after overlap without extending or clipping the loop", async () => {
  const rate = 48000;
  const ch = Float32Array.from({ length: rate * 3 }, (_, i) => 0.4 * Math.sin((2 * Math.PI * 440 * i) / rate));
  const { output } = await runJob(
    pixelBusGame,
    "pixel_bus.audio_conform",
    {
      type: "MUSIC",
      target_slot: "music.bgm",
      derived_from: ["source"],
      loop: { crossfade_ms: 500 },
    },
    {
      inputs: {
        derived_from: [
          {
            item_id: "source",
            product: "audio",
            attributes: { production_usage: "production", type: "MUSIC", name: "Test", description: "test" },
            content: encodeWav({ sampleRate: rate, channels: [ch, ch.slice()] }),
            media_type: "audio/wav",
          },
        ],
      },
    },
  );
  const r = measureAudio(output?.items[0]?.content.bytes as Uint8Array);
  expect(r.channels).toBe(2);
  expect(r.true_peak_db).toBeLessThanOrEqual(-1);
  expect(Math.abs(r.loudness_lufs + 16)).toBeLessThanOrEqual(1);
  expect(r.duration_ms).toBeCloseTo(2500, -1);
});

test("a production candidate keeps its full phrase for later conformance", async () => {
  const { output } = await runJob(pixelBusGame, "pixel_bus.audio_synthesize", {
    target_slot: "sfx.board",
    name: "制作候选",
    description: "待裁切",
    category: "toys",
    recipe: {
      duration_seconds: 0.6,
      layers: [{ source: "sine", frequency_hz: 440, attack_seconds: 0.003, hold_seconds: 0.4, decay_seconds: 0.1 }],
      seed: 29,
    },
  });
  expect(measureAudio(output?.items[0]?.content.bytes as Uint8Array).duration_ms).toBeGreaterThan(400);
});

test("music may be generated before looping while a wrong type is refused before buying", async () => {
  const ch = Float32Array.from({ length: 96000 }, (_, i) => 0.2 * Math.sin((2 * Math.PI * 330 * i) / 48000));
  const bytes = encodeWav({ sampleRate: 48000, channels: [ch, ch.slice()] });
  const stubs = {
    "audio.generate": () => ({
      result: { evidence_id: "ev", model: "fake-audio" },
      audio_evidence: [{ id: "ev", media_type: "audio/wav", content: bytes }],
    }),
  };
  const common = { target_slot: "music.bgm", name: "待循环候选", description: "后续规整", prompt: "instrumental" };
  const { output } = await runJob(pixelBusGame, "pixel_bus.audio_generate", { ...common, type: "MUSIC" }, { stubs });
  expect(output?.items).toHaveLength(1);
  expect(output?.items[0]?.attributes).toHaveProperty("loopable", false);
  let purchased = false;
  await expect(
    runJob(
      pixelBusGame,
      "pixel_bus.audio_generate",
      { ...common, type: "SFX" },
      {
        stubs: {
          "audio.generate": () => {
            purchased = true;
            return stubs["audio.generate"]();
          },
        },
      },
    ),
  ).rejects.toMatchObject({ code: "PIXEL_BUS_AUDIO_RANGE" });
  expect(purchased).toBe(false);
});
