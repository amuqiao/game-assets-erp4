// 音频件的原件（ERP4 ADR-0042 §1、§8）：导入与模型返回的音频原样存（WAV、MP3、OGG），规整产出的规范件是 48 kHz 16 位
// PCM WAV；`validate_content` 只读文件头，`measure_content` 由服务端量出：技术参数（时长、声道、采样率、`canonical`）
// 一律有，听感读数（积分响度、真峰值、首尾静音、波形、接缝）只有规范件才有（全静音时没有，不报错）。api 进程不解码。
import type { AttributeValues } from "@erp4/sdk";
import { AUDIO_MEDIA_TYPES, AudioError, type AudioMeasurement, measureAudioContent } from "@erp4/sdk/audio";

/** 件的原件可以是这三种（规整产出的规范件为 WAV）。 */
export const AUDIO_CONTENT_MEDIA_TYPES = [AUDIO_MEDIA_TYPES.WAV, AUDIO_MEDIA_TYPES.MP3, AUDIO_MEDIA_TYPES.OGG];
export const SOUND_MEDIA_TYPE = AUDIO_MEDIA_TYPES.WAV;

/** 内容上限（字节）：64 MiB，约 5.8 分钟立体声规范 WAV。 */
export const AUDIO_MAX_BYTES = 64 * 1024 * 1024;

/** 文件头读不出（认不出格式、头不合规）就是不合格；不解码，解码问题留给规整 Job 显式暴露。 */
export function validateAudioContent(bytes: Uint8Array): string[] {
  try {
    measureAudioContent(bytes);
    return [];
  } catch (error) {
    if (error instanceof AudioError) return [`音频文件头不合格（${error.code}）：${error.message}`];
    throw error;
  }
}

/** 读数写成属性：听感读数缺（非规范件、全静音）就不写。 */
export function audioAttributes(measurement: AudioMeasurement): AttributeValues {
  const { listening } = measurement;
  return {
    duration_ms: measurement.duration_ms,
    channels: measurement.channels,
    sample_rate: measurement.sample_rate,
    canonical: measurement.canonical,
    ...(listening === null
      ? {}
      : {
          loudness_lufs: listening.loudness_lufs,
          true_peak_db: listening.true_peak_db,
          head_silence_ms: listening.head_silence_ms,
          tail_silence_ms: listening.tail_silence_ms,
          waveform: [...listening.waveform],
          seam_level_db: listening.seam_level_db,
          seam_jump: listening.seam_jump,
        }),
  };
}

export const measureAudioAttributes = (bytes: Uint8Array): AttributeValues =>
  audioAttributes(measureAudioContent(bytes));
