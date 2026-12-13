// 音频读数（ADR-0042 §8）：规范 WAV 的时长、声道、积分响度、真峰值、首尾静音、循环接缝与波形。
// 音效与音乐产品的 `measure_content` 调用 `measureAudio`；读数的阈值不在这里，在册位与档位条件里。
import { AudioError } from "./decode.ts";
import { type AudioHeader, readAudioHeader } from "./header.ts";
import { integratedLoudness, truePeak } from "./loudness.ts";
import { CANONICAL_SAMPLE_RATE, checkPcm, frameCount, type Pcm } from "./pcm.ts";
import { decodeWav, WavError } from "./wav.ts";

/** 首尾静音的门限（dBFS）。 */
export const SILENCE_THRESHOLD_DB = -60;
/** 循环接缝比较首尾各多长（毫秒）。 */
export const SEAM_WINDOW_MS = 20;
/** 波形的段数。 */
export const WAVEFORM_BINS = 96;

export interface AudioReadings {
  readonly duration_ms: number;
  readonly channels: number;
  /** 积分响度 LUFS，保留一位小数。 */
  readonly loudness_lufs: number;
  /** 真峰值 dBTP，保留一位小数。 */
  readonly true_peak_db: number;
  readonly head_silence_ms: number;
  readonly tail_silence_ms: number;
  /** 首尾各 20 ms 的均方根电平差（dB，绝对值，保留一位小数）；一端静音时为 0 与另一端的差，上限 96。 */
  readonly seam_level_db: number;
  /** 首尾拼接处的样本跳变（0–2，各声道最大值，保留三位小数）。 */
  readonly seam_jump: number;
  /** 96 段峰值（0–1，保留三位小数）。 */
  readonly waveform: readonly number[];
}

const round = (value: number, digits: number) => {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
};

const ms = (frames: number, rate: number) => Math.round((frames * 1000) / rate);

/** 首尾低于门限的帧数（任一声道超过门限即算有声）。 */
export function silenceFrames(pcm: Pcm, thresholdDb = SILENCE_THRESHOLD_DB): { head: number; tail: number } {
  checkPcm(pcm);
  const limit = 10 ** (thresholdDb / 20);
  const n = frameCount(pcm);
  const loud = (i: number) => pcm.channels.some((c) => Math.abs(c[i] as number) > limit);
  let head = 0;
  while (head < n && !loud(head)) head += 1;
  if (head === n) return { head: n, tail: 0 };
  let tail = 0;
  while (tail < n - head && !loud(n - 1 - tail)) tail += 1;
  return { head, tail };
}

function rmsDb(pcm: Pcm, from: number, to: number): number {
  let sum = 0;
  let count = 0;
  for (const c of pcm.channels)
    for (let i = from; i < to; i += 1) {
      sum += (c[i] as number) * (c[i] as number);
      count += 1;
    }
  return count === 0 || sum === 0 ? -96 : Math.max(-96, 10 * Math.log10(sum / count));
}

/** 循环接缝：首尾各 `SEAM_WINDOW_MS` 的电平差与拼接处的样本跳变。 */
export function seam(pcm: Pcm): { level_db: number; jump: number } {
  checkPcm(pcm);
  const n = frameCount(pcm);
  const window = Math.min(Math.round((SEAM_WINDOW_MS * pcm.sampleRate) / 1000), Math.floor(n / 2));
  if (window === 0) return { level_db: 0, jump: 0 };
  const level = Math.abs(rmsDb(pcm, 0, window) - rmsDb(pcm, n - window, n));
  const jump = Math.max(...pcm.channels.map((c) => Math.abs((c[0] as number) - (c[n - 1] as number))));
  return { level_db: round(level, 1), jump: round(jump, 3) };
}

/**
 * 包络：把 `[from, to)` 帧等分成 `bins` 段，每段取各声道的最大绝对值（0–1，三位小数）。`waveform` 是它对全长的特例；
 * 循环接缝图取接缝两侧各一段，用同一口径。
 */
export function envelope(pcm: Pcm, bins: number, from = 0, to = frameCount(pcm)): number[] {
  checkPcm(pcm);
  const n = frameCount(pcm);
  if (!Number.isInteger(bins) || bins < 1) throw new RangeError(`bins ${bins} must be a positive integer`);
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to > n || to - from < 1)
    throw new RangeError(`frame range [${from}, ${to}) is outside 0–${n}`);
  const span = to - from;
  return Array.from({ length: bins }, (_, b) => {
    const start = from + Math.floor((b * span) / bins);
    const end = from + Math.max(Math.floor((b * span) / bins) + 1, Math.floor(((b + 1) * span) / bins));
    let peak = 0;
    for (const c of pcm.channels)
      for (let i = start; i < Math.min(end, to); i += 1) peak = Math.max(peak, Math.abs(c[i] as number));
    return round(Math.min(1, peak), 3);
  });
}

/** 波形：全长的 `bins`（默认 96）段包络。 */
export function waveform(pcm: Pcm, bins = WAVEFORM_BINS): number[] {
  return envelope(pcm, bins);
}

/** 循环接缝图每侧的包络点数。 */
export const SEAM_ENVELOPE_BINS = 100;
/** 循环接缝图每侧最长取多少毫秒（不超过时长的一半）。 */
export const SEAM_ENVELOPE_MS = 500;

/**
 * 接缝两侧的包络：以接缝为 0，前一侧是结尾、后一侧是开头，各取 min(500 ms, 时长一半)，每侧 `SEAM_ENVELOPE_BINS` 点；
 * `points` 的 `ms` 是各点的段中心（结尾为负、开头为正），前后连起来是一条连续的线。
 */
export function seamEnvelope(pcm: Pcm): { window_ms: number; points: { ms: number; peak: number }[] } {
  checkPcm(pcm);
  const n = frameCount(pcm);
  const window = Math.min(Math.round((SEAM_ENVELOPE_MS * pcm.sampleRate) / 1000), Math.floor(n / 2));
  if (window < 1) throw new RangeError("audio is too short for a seam envelope");
  const tail = envelope(pcm, SEAM_ENVELOPE_BINS, n - window, n);
  const head = envelope(pcm, SEAM_ENVELOPE_BINS, 0, window);
  const windowMs = (window * 1000) / pcm.sampleRate;
  const at = (b: number) => round(((b + 0.5) * windowMs) / SEAM_ENVELOPE_BINS, 1);
  return {
    window_ms: round(windowMs, 1),
    points: [
      ...tail.map((peak, b) => ({ ms: round(at(b) - windowMs, 1), peak })),
      ...head.map((peak, b) => ({ ms: at(b), peak })),
    ],
  };
}

/** 量 PCM（不要求规范格式）。全静音抛 `AUDIO_SILENT`。 */
export function readPcm(pcm: Pcm): AudioReadings {
  checkPcm(pcm);
  const loudness = integratedLoudness(pcm);
  if (!Number.isFinite(loudness)) throw new AudioError("AUDIO_SILENT", "audio is silent");
  const rate = pcm.sampleRate;
  const silence = silenceFrames(pcm);
  const s = seam(pcm);
  return {
    duration_ms: ms(frameCount(pcm), rate),
    channels: pcm.channels.length,
    loudness_lufs: round(loudness, 1),
    true_peak_db: round(truePeak(pcm), 1),
    head_silence_ms: ms(silence.head, rate),
    tail_silence_ms: ms(silence.tail, rate),
    seam_level_db: s.level_db,
    seam_jump: s.jump,
    waveform: waveform(pcm),
  };
}

/** 量规范 WAV（48 kHz 16 位）：不是规范格式抛 `AUDIO_UNSUPPORTED`，全静音抛 `AUDIO_SILENT`。 */
export function measureAudio(bytes: Uint8Array): AudioReadings {
  let pcm: Pcm;
  try {
    pcm = decodeWav(bytes);
  } catch (error) {
    if (error instanceof WavError) throw new AudioError("AUDIO_UNSUPPORTED", `not a canonical WAV: ${error.message}`);
    throw error;
  }
  const bits = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint16(34, true);
  if (pcm.sampleRate !== CANONICAL_SAMPLE_RATE || bits !== 16)
    throw new AudioError("AUDIO_UNSUPPORTED", `not a canonical WAV: ${pcm.sampleRate} Hz ${bits}-bit`);
  return readPcm(pcm);
}

/** 听感读数：只有规范件才有（`AudioReadings` 去掉头部读到的时长与声道）。 */
export type ListeningReadings = Omit<AudioReadings, "duration_ms" | "channels">;

export interface AudioMeasurement extends AudioHeader {
  /** 规范件且不是全静音才有；其余为 `null`（不写听感读数，不报错）。 */
  readonly listening: ListeningReadings | null;
}

/**
 * 量一件音频原件（`measure_content` 用，ADR-0042 §8）：先读文件头；非规范件到此为止，不解码；规范件再量听感读数，
 * 全静音时只是没有听感读数，不抛错。
 */
export function measureAudioContent(bytes: Uint8Array): AudioMeasurement {
  const header = readAudioHeader(bytes);
  if (!header.canonical) return { ...header, listening: null };
  const pcm = decodeWav(bytes);
  if (!Number.isFinite(integratedLoudness(pcm))) return { ...header, listening: null };
  const { duration_ms: _duration, channels: _channels, ...listening } = readPcm(pcm);
  return { ...header, listening };
}
