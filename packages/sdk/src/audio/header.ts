// 音频文件头读取（ADR-0042 §8）：只读头部，不解码——格式、采样率、声道、时长、是否规范格式。api 进程不解码，所以导入与产件
// 的 `measure_content` 对非规范件只走这里。WAV 读 `fmt ` 与 `data` 块；MP3 按帧头逐帧扫描（跳过 ID3v2 与 Xing/Info 信息帧）；
// OGG Vorbis 读首页的标识头，时长取最后一页的 granule 位置。读不出即抛 AudioError，不猜。
import { AudioError, type AudioFormat, sniffAudio } from "./decode.ts";
import { CANONICAL_SAMPLE_RATE } from "./pcm.ts";

export interface AudioHeader {
  readonly format: AudioFormat;
  readonly sample_rate: number;
  readonly channels: number;
  readonly duration_ms: number;
  /** 每声道的样本数（素材包的 `sample_frames`，ADR-0044 §5）。 */
  readonly sample_frames: number;
  /** 规范格式：48 kHz 16 位整数 PCM WAV，单声道或立体声（只看格式，不看内容）。 */
  readonly canonical: boolean;
}

const fail = (message: string): never => {
  throw new AudioError("AUDIO_DECODE", message);
};

const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const tag = (bytes: Uint8Array, at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
const ms = (frames: number, rate: number) => Math.round((frames * 1000) / rate);

// ---- WAV ---------------------------------------------------------------------------------------------------------

function wavHeader(bytes: Uint8Array): AudioHeader {
  const v = view(bytes);
  let fmt: { code: number; channels: number; rate: number; bits: number } | undefined;
  for (let at = 12; at + 8 <= bytes.length; ) {
    const id = tag(bytes, at);
    const size = v.getUint32(at + 4, true);
    const body = at + 8;
    if (id === "fmt ") {
      if (size < 16 || body + size > bytes.length) return fail("WAV fmt chunk is truncated");
      let code = v.getUint16(body, true);
      if (code === 0xfffe) {
        if (size < 40) return fail("WAV extensible fmt chunk is truncated");
        code = v.getUint16(body + 24, true);
      }
      fmt = {
        code,
        channels: v.getUint16(body + 2, true),
        rate: v.getUint32(body + 4, true),
        bits: v.getUint16(body + 14, true),
      };
    } else if (id === "data") {
      if (fmt === undefined) return fail("WAV data chunk comes before fmt");
      if (fmt.channels < 1 || fmt.bits < 8) return fail("WAV fmt chunk is invalid");
      // 流式写出的文件把 data 长度记成最大值：按文件实际剩余长度取整帧。
      const available = Math.min(size, bytes.length - body);
      const frames = Math.floor(available / ((fmt.bits / 8) * fmt.channels));
      return {
        format: "WAV",
        sample_rate: fmt.rate,
        channels: fmt.channels,
        duration_ms: ms(frames, fmt.rate),
        sample_frames: frames,
        canonical: fmt.code === 1 && fmt.bits === 16 && fmt.rate === CANONICAL_SAMPLE_RATE && fmt.channels <= 2,
      };
    }
    at = body + size + (size % 2);
  }
  return fail(fmt === undefined ? "WAV has no fmt chunk" : "WAV has no data chunk");
}

// ---- MP3 ---------------------------------------------------------------------------------------------------------

const MPEG1_L1 = [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448];
const MPEG1_L2 = [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384];
const MPEG1_L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const MPEG2_L1 = [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256];
const MPEG2_L23 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const RATES_V1 = [44_100, 48_000, 32_000];

interface Mp3Frame {
  readonly length: number;
  readonly samples: number;
  readonly rate: number;
  readonly channels: number;
  readonly xing: boolean;
}

/** `at` 处的 MPEG 音频帧头；不是合法帧头为 `null`。 */
function mp3Frame(bytes: Uint8Array, at: number): Mp3Frame | null {
  if (at + 4 > bytes.length) return null;
  const b1 = bytes[at + 1] as number;
  const b2 = bytes[at + 2] as number;
  if (bytes[at] !== 0xff || (b1 & 0xe0) !== 0xe0) return null;
  const versionBits = (b1 >> 3) & 3; // 0 = 2.5，1 保留，2 = MPEG2，3 = MPEG1
  const layerBits = (b1 >> 1) & 3; // 1 = Layer III，2 = II，3 = I
  const bitrateIndex = b2 >> 4;
  const rateIndex = (b2 >> 2) & 3;
  if (versionBits === 1 || layerBits === 0 || bitrateIndex === 0 || bitrateIndex === 15 || rateIndex === 3) return null;
  const mpeg1 = versionBits === 3;
  const layer = 4 - layerBits;
  const table = mpeg1 ? [MPEG1_L1, MPEG1_L2, MPEG1_L3][layer - 1] : layer === 1 ? MPEG2_L1 : MPEG2_L23;
  const kbps = (table as number[])[bitrateIndex] as number;
  const rate = (RATES_V1[rateIndex] as number) / (mpeg1 ? 1 : versionBits === 2 ? 2 : 4);
  const padding = (b2 >> 1) & 1;
  const samples = layer === 1 ? 384 : layer === 3 && !mpeg1 ? 576 : 1152;
  const length =
    layer === 1
      ? (Math.floor((12 * kbps * 1000) / rate) + padding) * 4
      : Math.floor(((layer === 3 && !mpeg1 ? 72 : 144) * kbps * 1000) / rate) + padding;
  const channels = (bytes[at + 3] as number) >> 6 === 3 ? 1 : 2;
  // 信息帧（LAME/Xing）：边信息之后的 "Xing" 或 "Info"，不是音频。
  const side = mpeg1 ? (channels === 1 ? 17 : 32) : channels === 1 ? 9 : 17;
  const marker = tag(bytes, at + 4 + side);
  return { length, samples, rate, channels, xing: marker === "Xing" || marker === "Info" };
}

function mp3Header(bytes: Uint8Array): AudioHeader {
  let at = 0;
  if (tag(bytes, 0).startsWith("ID3")) {
    if (bytes.length < 10) return fail("MP3 ID3 tag is truncated");
    const v = view(bytes);
    at =
      10 +
      (((v.getUint8(6) & 0x7f) << 21) |
        ((v.getUint8(7) & 0x7f) << 14) |
        ((v.getUint8(8) & 0x7f) << 7) |
        (v.getUint8(9) & 0x7f));
  }
  let samples = 0;
  let rate = 0;
  let channels = 0;
  while (at + 4 <= bytes.length) {
    const frame = mp3Frame(bytes, at);
    // 一帧必须落在文件内，且其后要么是文件尾、要么是下一帧：否则这个同步字是巧合，逐字节再找。
    const next = frame === null ? -1 : at + frame.length;
    const chained =
      frame !== null &&
      next <= bytes.length &&
      (next === bytes.length || mp3Frame(bytes, next) !== null || tag(bytes, next).startsWith("TAG"));
    if (frame === null || !chained) {
      at += 1;
      continue;
    }
    if (rate === 0) {
      rate = frame.rate;
      channels = frame.channels;
    }
    if (!frame.xing) samples += frame.samples;
    at = next;
  }
  if (rate === 0 || samples === 0) return fail("MP3 has no audio frames");
  return {
    format: "MP3",
    sample_rate: rate,
    channels,
    duration_ms: ms(samples, rate),
    sample_frames: samples,
    canonical: false,
  };
}

// ---- OGG ---------------------------------------------------------------------------------------------------------

function oggHeader(bytes: Uint8Array): AudioHeader {
  const v = view(bytes);
  if (bytes.length < 28 || tag(bytes, 0) !== "OggS") return fail("OGG has no first page");
  const first = 27 + (bytes[26] as number);
  if (bytes.length < first + 16 || tag(bytes, first + 1) !== "vorb" || bytes[first] !== 1)
    throw new AudioError("AUDIO_UNSUPPORTED", "OGG is not Vorbis");
  const channels = v.getUint8(first + 11);
  const rate = v.getUint32(first + 12, true);
  if (channels < 1 || rate < 1) return fail("OGG Vorbis identification header is invalid");
  // 逐页走段表，取最后一个有效的 granule 位置（-1 表示这一页没有包结束）。
  let granule = -1n;
  for (let at = 0; at + 27 <= bytes.length && tag(bytes, at) === "OggS"; ) {
    const segments = bytes[at + 26] as number;
    if (at + 27 + segments > bytes.length) break;
    let body = 0;
    for (let i = 0; i < segments; i += 1) body += bytes[at + 27 + i] as number;
    const position = v.getBigInt64(at + 6, true);
    if (position >= 0n) granule = position;
    at += 27 + segments + body;
  }
  if (granule <= 0n) return fail("OGG has no granule position");
  return {
    format: "OGG",
    sample_rate: rate,
    channels,
    duration_ms: ms(Number(granule), rate),
    sample_frames: Number(granule),
    canonical: false,
  };
}

/** 读文件头：格式、采样率、声道、时长与是否规范格式。认不出格式抛 `AUDIO_UNSUPPORTED`，头不合规抛 `AUDIO_DECODE`。 */
export function readAudioHeader(bytes: Uint8Array): AudioHeader {
  const format = sniffAudio(bytes);
  if (format === null) throw new AudioError("AUDIO_UNSUPPORTED", "not a WAV, MP3 or OGG file");
  if (format === "WAV") return wavHeader(bytes);
  return format === "MP3" ? mp3Header(bytes) : oggHeader(bytes);
}
