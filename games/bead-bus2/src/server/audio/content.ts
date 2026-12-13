// 音频类产品的原件（ERP4 ADR-0042 §1、§3、§8）：参考音频原样存（WAV、MP3、OGG，只按文件头嗅探、不解码）；声音风格是一份
// JSON（`application/vnd.erp4.sound-style+json`：音色与调性、禁止事项、提示词前缀，不含响度）；音效与音乐是规范 WAV
// （48 kHz 16 位），读数由服务端量出（`measureAudio`）。原件的写法与读法只在这里。
import { type AttributeValues, z } from "@erp4/sdk";
import { AUDIO_MEDIA_TYPES, AudioError, type AudioReadings, measureAudio, sniffAudio } from "@erp4/sdk/audio";

export const SOUND_STYLE_MEDIA_TYPE = "application/vnd.erp4.sound-style+json";
export const REFERENCE_AUDIO_MEDIA_TYPES = [AUDIO_MEDIA_TYPES.WAV, AUDIO_MEDIA_TYPES.MP3, AUDIO_MEDIA_TYPES.OGG];
export const SOUND_MEDIA_TYPE = AUDIO_MEDIA_TYPES.WAV;

/** 参考音频与音乐的内容上限（字节）：64 MiB，约 5.8 分钟立体声规范 WAV。 */
export const AUDIO_MAX_BYTES = 64 * 1024 * 1024;

/** 每一段说明的长度上限（字符）。 */
export const SOUND_STYLE_TEXT_MAX = 1000;

const text = (title: string) => z.string().max(SOUND_STYLE_TEXT_MAX).meta({ title });

/** 声音风格原件：三段自由文本；响度不在这里，规整按游戏令牌归一（ADR-0042 §3）。 */
export const SoundStyleContent = z.strictObject({
  timbre: text("音色与调性"),
  forbidden: text("禁止事项"),
  prompt_prefix: text("提示词前缀"),
});
export type SoundStyleContent = z.output<typeof SoundStyleContent>;

/** 原件按字段展示时的标题（产品声明 `media.fields`）。 */
export const SOUND_STYLE_FIELDS = [
  { key: "timbre", title: "音色与调性" },
  { key: "forbidden", title: "禁止事项" },
  { key: "prompt_prefix", title: "提示词前缀" },
] as const;

export function encodeSoundStyle(content: SoundStyleContent): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(SoundStyleContent.parse(content)));
}

export function decodeSoundStyle(bytes: Uint8Array): SoundStyleContent {
  return SoundStyleContent.parse(JSON.parse(new TextDecoder().decode(bytes)));
}

export function validateSoundStyleContent(bytes: Uint8Array): string[] {
  try {
    decodeSoundStyle(bytes);
    return [];
  } catch (error) {
    return [`声音风格原件不合格：${error instanceof Error ? error.message : String(error)}`];
  }
}

/** 参考音频只按文件头嗅探（WAV、MP3、OGG），不解码：解码留给规整 Job，失败在那里显式暴露。 */
export function validateReferenceAudio(bytes: Uint8Array): string[] {
  return sniffAudio(bytes) === null ? ["不是 WAV、MP3 或 OGG 文件（按文件头认）"] : [];
}

/** 音效与音乐必须是能量出读数的规范 WAV（48 kHz 16 位、非全静音）。 */
export function validateSoundContent(bytes: Uint8Array): string[] {
  try {
    measureAudio(bytes);
    return [];
  } catch (error) {
    if (error instanceof AudioError) return [`不是可用的规范 WAV（${error.code}）：${error.message}`];
    throw error;
  }
}

const sfxValues = (r: AudioReadings): AttributeValues => ({
  duration_ms: r.duration_ms,
  channels: r.channels,
  loudness_lufs: r.loudness_lufs,
  true_peak_db: r.true_peak_db,
  head_silence_ms: r.head_silence_ms,
  tail_silence_ms: r.tail_silence_ms,
  waveform: [...r.waveform],
});

/** 音效的读数：时长、声道、积分响度、真峰值、首尾静音、波形。 */
export const measureSfx = (bytes: Uint8Array): AttributeValues => sfxValues(measureAudio(bytes));

/** 音乐的读数：音效的全部，加循环接缝。 */
export function measureMusic(bytes: Uint8Array): AttributeValues {
  const r = measureAudio(bytes);
  return { ...sfxValues(r), seam_level_db: r.seam_level_db, seam_jump: r.seam_jump };
}
