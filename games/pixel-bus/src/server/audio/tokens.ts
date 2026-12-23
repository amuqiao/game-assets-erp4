// 音频令牌与预设（ERP4 ADR-0042 §7、§17，M11 阶段 3a、3c）：规整的目标与上限按 `type`（音效、音乐、语音）各一份，本地合成的预设一张表，都写在
// `data/` 的 JSON 里（可调值不进 Job 代码）；读不合格时在游戏装配时即抛出，消息列出全部问题。
import { readFileSync } from "node:fs";
import { z } from "@erp4/sdk";
import type { ConformOptions, SynthRecipeInput } from "@erp4/sdk/audio";
import { AUDIO_CATEGORY_KEYS } from "./categories.ts";

const Target = z.strictObject({
  channels: z.union([z.literal(1), z.literal(2)]),
  target_lufs: z.number().min(-40).max(0),
  true_peak_ceiling_db: z.number().min(-20).max(0),
  max_limiter_gain_db: z.number().min(0).max(24),
  max_head_silence_ms: z.number().min(0).max(5000),
  max_tail_silence_ms: z.number().min(0).max(5000),
  max_duration_ms: z.int().min(100).max(600_000),
});

const Conform = z.strictObject({
  note: z.string(),
  /** 电平尺里目标响度的容差（LU）：区间带是目标 ± 它（只画在报告里，不判定）。 */
  loudness_tolerance_lu: z.number().min(0).max(6),
  sfx: Target,
  music: Target,
  voice: Target,
  trim: z.strictObject({ fade_ms: z.int().min(0).max(5000) }),
  loop: z.strictObject({ crossfade_ms: z.int().min(1).max(30_000) }),
});

export type AudioTarget = keyof Pick<z.output<typeof Conform>, "sfx" | "music" | "voice">;

/** 件的 `type` 取哪一份规整令牌。 */
export const AUDIO_TARGET_OF = { SFX: "sfx", MUSIC: "music", VOICE: "voice" } as const satisfies Record<
  string,
  AudioTarget
>;
export type AudioType = keyof typeof AUDIO_TARGET_OF;
export type AudioTokens = z.output<typeof Conform>;

export function readAudioTokens(value: unknown): AudioTokens {
  const parsed = Conform.safeParse(value);
  if (!parsed.success) throw new Error(`audio tokens are invalid: ${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

export const AUDIO_TOKENS: AudioTokens = readAudioTokens(
  JSON.parse(readFileSync(new URL("../data/audio-conform.json", import.meta.url), "utf8")),
);

/** 一种 `type` 的规整参数（交给 `conformAudio`）。 */
export const conformOptions = (type: AudioType): ConformOptions => ({ ...AUDIO_TOKENS[AUDIO_TARGET_OF[type]] });

// ---- 音效预设 ------------------------------------------------------------------------------------------------------

const PRESET_NAME = /^[a-z][a-z0-9_]{0,31}$/;

const Preset = z.strictObject({
  name: z.string().regex(PRESET_NAME),
  title: z.string().min(1),
  source: z.enum(["sine", "triangle", "square", "saw", "noise"]),
  start_hz: z.number().min(10).max(16_000),
  end_hz: z.number().min(10).max(16_000),
  decay_seconds: z.number().min(0).max(10),
  duration_seconds: z.number().min(0.05).max(10),
  description: z.string().min(1).max(600),
  category: z.enum(AUDIO_CATEGORY_KEYS),
});
export type SfxPreset = z.output<typeof Preset>;

const Presets = z.strictObject({ note: z.string(), presets: z.array(Preset).min(1) });

export function readSfxPresets(value: unknown): readonly SfxPreset[] {
  const parsed = Presets.safeParse(value);
  if (!parsed.success) throw new Error(`audio presets are invalid: ${z.prettifyError(parsed.error)}`);
  const names = parsed.data.presets.map((p) => p.name);
  if (new Set(names).size !== names.length) throw new Error("audio presets are invalid: duplicate preset name");
  return parsed.data.presets;
}

export const SFX_PRESETS: readonly SfxPreset[] = readSfxPresets(
  JSON.parse(readFileSync(new URL("../data/audio-presets.json", import.meta.url), "utf8")),
);

/** 预设名（供参数枚举，装配时即定）。 */
export const SFX_PRESET_NAMES = SFX_PRESETS.map((p) => p.name) as [string, ...string[]];

/** 噪声层占比的默认值（gaa：8%）；声源本身是噪声时不叠。 */
const NOISE_MIX = 0.08;
const db = (ratio: number) => Math.max(-60, Math.min(12, 20 * Math.log10(Math.max(ratio, 1e-3))));

export interface PresetOverrides {
  readonly duration_seconds?: number | undefined;
  readonly seed?: number | undefined;
}

/** 预设展开成配方：一层音调，非噪声声源再叠一层同包络的噪声（gaa `_preset_layers`）。 */
export function presetRecipe(preset: SfxPreset, overrides: PresetOverrides = {}): SynthRecipeInput {
  const duration = overrides.duration_seconds ?? preset.duration_seconds;
  const tone = {
    source: preset.source,
    duration_seconds: duration,
    frequency_hz: preset.start_hz,
    frequency_end_hz: preset.end_hz,
    pitch_curve: "linear" as const,
    attack_seconds: 0.005,
    decay_seconds: preset.decay_seconds,
  };
  const layers =
    preset.source === "noise"
      ? [tone]
      : [tone, { ...tone, source: "noise" as const, gain_db: db(NOISE_MIX / (1 - NOISE_MIX)) }];
  // 锯齿波的陡沿会抬高重采样后的峰值。先限制高频，保留基频与颗粒感。
  const shaped =
    preset.source === "saw"
      ? layers.map((layer) => ({ ...layer, filter: "lowpass" as const, cutoff_hz: 4800, resonance_q: 0.71 }))
      : layers;
  return { duration_seconds: duration, layers: shaped, room: 0, seed: overrides.seed ?? 0 };
}
