// 音频解码（ADR-0042 §7「规整」、§11）：按文件头嗅探 WAV、MP3、OGG Vorbis，解成平面浮点 PCM。
// MP3 与 OGG 用 wasm-audio-decoders（mpg123、libvorbis 编译成 WASM，ADR-0004「音频依赖」）；它们出错不抛异常、
// 只把错误放进返回值的 `errors`，这里见到错误或解出 0 个样本即失败，不静默截短。
import { OggVorbisDecoder } from "@wasm-audio-decoders/ogg-vorbis";
import { MPEGDecoder } from "mpg123-decoder";
import { checkPcm, type Pcm } from "./pcm.ts";
import { decodeWav, WavError } from "./wav.ts";

export const AUDIO_FORMATS = ["WAV", "MP3", "OGG"] as const;
export type AudioFormat = (typeof AUDIO_FORMATS)[number];

/** 各格式的媒体类型（导入与证据按它存）。 */
export const AUDIO_MEDIA_TYPES: Readonly<Record<AudioFormat, string>> = {
  WAV: "audio/wav",
  MP3: "audio/mpeg",
  OGG: "audio/ogg",
};

export type AudioErrorCode = "AUDIO_UNSUPPORTED" | "AUDIO_DECODE" | "AUDIO_SILENT";

export class AudioError extends Error {
  readonly code: AudioErrorCode;
  constructor(code: AudioErrorCode, message: string) {
    super(message);
    this.name = "AudioError";
    this.code = code;
  }
}

const at = (bytes: Uint8Array, offset: number, text: string) =>
  bytes.length >= offset + text.length && [...text].every((c, i) => bytes[offset + i] === c.charCodeAt(0));

/** 按文件头认格式；认不出为 `null`。MP3 认 ID3 标签或 MPEG 帧同步字（11 位全 1，层不为保留值）。 */
export function sniffAudio(bytes: Uint8Array): AudioFormat | null {
  if (at(bytes, 0, "RIFF") && at(bytes, 8, "WAVE")) return "WAV";
  if (at(bytes, 0, "OggS")) return "OGG";
  if (at(bytes, 0, "ID3")) return "MP3";
  const b0 = bytes[0] ?? 0;
  const b1 = bytes[1] ?? 0;
  if (b0 === 0xff && (b1 & 0xe0) === 0xe0 && (b1 & 0x06) !== 0) return "MP3";
  return null;
}

export interface DecodedAudio {
  readonly format: AudioFormat;
  readonly pcm: Pcm;
}

function fromDecoder(
  format: AudioFormat,
  out: {
    channelData: Float32Array[];
    samplesDecoded: number;
    sampleRate: number;
    errors: readonly { message: string }[];
  },
): DecodedAudio {
  if (out.errors.length > 0)
    throw new AudioError("AUDIO_DECODE", `${format} decode failed: ${out.errors[0]?.message ?? "unknown error"}`);
  if (out.samplesDecoded === 0) throw new AudioError("AUDIO_DECODE", `${format} decode produced no samples`);
  const channels = out.channelData.slice(0, 2).map((c) => c.slice(0, out.samplesDecoded));
  const pcm = { sampleRate: out.sampleRate, channels };
  checkPcm(pcm);
  return { format, pcm };
}

/** 解码 WAV（单、双声道）、MP3 或 OGG Vorbis（多于两声道的只取前两个）。认不出格式抛 `AUDIO_UNSUPPORTED`，解码失败抛 `AUDIO_DECODE`。 */
export async function decodeAudio(bytes: Uint8Array): Promise<DecodedAudio> {
  const format = sniffAudio(bytes);
  if (format === null) throw new AudioError("AUDIO_UNSUPPORTED", "not a WAV, MP3 or OGG file");
  if (format === "WAV") {
    try {
      const pcm = decodeWav(bytes);
      if ((pcm.channels[0]?.length ?? 0) === 0) throw new AudioError("AUDIO_DECODE", "WAV has no samples");
      return { format, pcm };
    } catch (error) {
      if (error instanceof WavError) throw new AudioError("AUDIO_DECODE", `WAV decode failed: ${error.message}`);
      throw error;
    }
  }
  if (format === "MP3") {
    const decoder = new MPEGDecoder();
    await decoder.ready;
    try {
      return fromDecoder(format, decoder.decode(bytes));
    } finally {
      decoder.free();
    }
  }
  const decoder = new OggVorbisDecoder();
  await decoder.ready;
  try {
    return fromDecoder(format, await decoder.decodeFile(bytes));
  } finally {
    decoder.free();
  }
}
