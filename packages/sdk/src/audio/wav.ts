// WAV（RIFF）读写（ADR-0042 §11）：写出 16 位整数 PCM（规范格式的位深）；读入整数 PCM 8/16/24/32 位与 32 位浮点，
// 含 WAVE_FORMAT_EXTENSIBLE 的这两种子格式。逐块走 RIFF，只认 `fmt ` 与 `data`，其余块跳过；不合规即 WavError。
import { checkPcm, frameCount, type Pcm } from "./pcm.ts";

export type WavErrorCode = "WAV_HEADER" | "WAV_TRUNCATED" | "WAV_UNSUPPORTED";

export class WavError extends Error {
  readonly code: WavErrorCode;
  constructor(code: WavErrorCode, message: string) {
    super(message);
    this.name = "WavError";
    this.code = code;
  }
}

const FORMAT_PCM = 1;
const FORMAT_FLOAT = 3;
const FORMAT_EXTENSIBLE = 0xfffe;

const ascii = (view: DataView, at: number) =>
  String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3));

/** 16 位整数 PCM 的 WAV；样本先夹到 [-1, 1] 再量化（四舍五入），同样本同字节。 */
export function encodeWav(pcm: Pcm): Uint8Array {
  checkPcm(pcm);
  const channels = pcm.channels.length;
  const frames = frameCount(pcm);
  const dataBytes = frames * channels * 2;
  const bytes = new Uint8Array(44 + dataBytes);
  const view = new DataView(bytes.buffer);
  const text = (at: number, value: string) => {
    for (let i = 0; i < 4; i += 1) view.setUint8(at + i, value.charCodeAt(i));
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, FORMAT_PCM, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, pcm.sampleRate, true);
  view.setUint32(28, pcm.sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, dataBytes, true);
  let at = 44;
  for (let frame = 0; frame < frames; frame += 1)
    for (const channel of pcm.channels) {
      const sample = Math.max(-1, Math.min(1, channel[frame] as number));
      view.setInt16(at, Math.round(sample < 0 ? sample * 0x8000 : sample * 0x7fff), true);
      at += 2;
    }
  return bytes;
}

interface Format {
  readonly code: number;
  readonly channels: number;
  readonly sampleRate: number;
  readonly bits: number;
}

function readFormat(view: DataView, at: number, size: number): Format {
  if (size < 16) throw new WavError("WAV_HEADER", "fmt chunk is shorter than 16 bytes");
  let code = view.getUint16(at, true);
  const channels = view.getUint16(at + 2, true);
  const sampleRate = view.getUint32(at + 4, true);
  const bits = view.getUint16(at + 14, true);
  if (code === FORMAT_EXTENSIBLE) {
    if (size < 40) throw new WavError("WAV_HEADER", "extensible fmt chunk is shorter than 40 bytes");
    code = view.getUint16(at + 24, true);
  }
  return { code, channels, sampleRate, bits };
}

function sampleReader(view: DataView, format: Format): (at: number) => number {
  const { code, bits } = format;
  if (code === FORMAT_FLOAT && bits === 32) return (at) => view.getFloat32(at, true);
  if (code !== FORMAT_PCM) throw new WavError("WAV_UNSUPPORTED", `format ${code}/${bits} bits is not supported`);
  switch (bits) {
    case 8:
      return (at) => (view.getUint8(at) - 128) / 128;
    case 16:
      return (at) => view.getInt16(at, true) / 0x8000;
    case 24:
      return (at) => {
        const value = view.getUint8(at) | (view.getUint8(at + 1) << 8) | (view.getInt8(at + 2) << 16);
        return value / 0x800000;
      };
    case 32:
      return (at) => view.getInt32(at, true) / 0x80000000;
    default:
      throw new WavError("WAV_UNSUPPORTED", `${bits}-bit integer PCM is not supported`);
  }
}

/** 读 WAV 成平面浮点 PCM；单声道与双声道。 */
export function decodeWav(bytes: Uint8Array): Pcm {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 12 || ascii(view, 0) !== "RIFF" || ascii(view, 8) !== "WAVE")
    throw new WavError("WAV_HEADER", "not a RIFF/WAVE file");
  let format: Format | undefined;
  let data: { at: number; size: number } | undefined;
  for (let at = 12; at + 8 <= bytes.length; ) {
    const id = ascii(view, at);
    const size = view.getUint32(at + 4, true);
    const body = at + 8;
    if (id === "fmt ") {
      if (body + size > bytes.length) throw new WavError("WAV_TRUNCATED", "fmt chunk runs past the end");
      format = readFormat(view, body, size);
    } else if (id === "data") {
      if (format === undefined) throw new WavError("WAV_HEADER", "data chunk before fmt chunk");
      // 流式写出的文件把 data 长度记成最大值：按文件实际剩余长度取整帧。
      data = { at: body, size: Math.min(size, bytes.length - body) };
      break;
    }
    at = body + size + (size % 2);
  }
  if (format === undefined) throw new WavError("WAV_HEADER", "no fmt chunk");
  if (data === undefined) throw new WavError("WAV_TRUNCATED", "no data chunk");
  if (format.channels < 1 || format.channels > 2)
    throw new WavError("WAV_UNSUPPORTED", `${format.channels} channels (only 1 or 2)`);
  const read = sampleReader(view, format);
  const width = format.bits / 8;
  const frames = Math.floor(data.size / (width * format.channels));
  const channels = Array.from({ length: format.channels }, () => new Float32Array(frames));
  for (let frame = 0; frame < frames; frame += 1)
    for (let c = 0; c < format.channels; c += 1)
      (channels[c] as Float32Array)[frame] = read(data.at + (frame * format.channels + c) * width);
  const pcm = { sampleRate: format.sampleRate, channels };
  try {
    checkPcm(pcm);
  } catch (error) {
    throw new WavError("WAV_UNSUPPORTED", (error as Error).message);
  }
  return pcm;
}
