// 声谱（ADR-0042 §12「声谱」）：短时傅里叶变换（STFT），固定窗与步长，频率取对数刻度的频带，强度取 dB 并取整到 1 dB。
// 自写：只需要一个确定性的、定长的基 2 FFT，不为它引入依赖；纯 TS、同输入逐位同结果（只用 `Math` 的确定性函数）。
import { checkPcm, frameCount, type Pcm } from "./pcm.ts";

/** 声谱产出的版本；变了就是另一种图，报告可据此区分。 */
export const AUDIO_SPECTROGRAM_PROCESS = Object.freeze({ id: "audio_spectrogram", version: 1 });

/** 固定窗长（样本，Hann）与步长；48 kHz 下窗约 43 ms、步长约 10.7 ms。 */
export const STFT_WINDOW = 2048;
export const STFT_HOP = 512;
/** 格子上限（ADR-0042 §12）：时间方向最多 256 列，频率方向 64 行（频带）。 */
export const SPECTROGRAM_MAX_COLUMNS = 256;
export const SPECTROGRAM_BANDS = 64;
/** 频率范围（Hz，对数刻度）。 */
export const SPECTROGRAM_MIN_HZ = 50;
export const SPECTROGRAM_MAX_HZ = 20_000;
/** 强度范围（dBFS）：满幅正弦为 0，低于下限的一律记下限。 */
export const SPECTROGRAM_DB_MIN = -90;
export const SPECTROGRAM_DB_MAX = 0;

export interface Spectrogram {
  /** 每列的中心时刻（毫秒，取整）。 */
  readonly times_ms: readonly number[];
  /** 每个频带的中心频率（Hz，取整，对数等距）。 */
  readonly frequencies_hz: readonly number[];
  /** `db[频带][列]`，整数 dBFS，范围 `SPECTROGRAM_DB_MIN`–`SPECTROGRAM_DB_MAX`。 */
  readonly db: readonly (readonly number[])[];
}

/** 原地基 2 FFT（迭代、Cooley–Tukey）；`re` 与 `im` 等长且为 2 的幂。 */
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j] as number, re[i] as number];
      [im[i], im[j]] = [im[j] as number, im[i] as number];
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const angle = (-2 * Math.PI) / size;
    const half = size >> 1;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < half; k += 1) {
        const wr = Math.cos(angle * k);
        const wi = Math.sin(angle * k);
        const a = start + k;
        const b = a + half;
        const tr = (re[b] as number) * wr - (im[b] as number) * wi;
        const ti = (re[b] as number) * wi + (im[b] as number) * wr;
        re[b] = (re[a] as number) - tr;
        im[b] = (im[a] as number) - ti;
        re[a] = (re[a] as number) + tr;
        im[a] = (im[a] as number) + ti;
      }
    }
  }
}

const HANN = Float64Array.from(
  { length: STFT_WINDOW },
  (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / STFT_WINDOW),
);
const HANN_SUM = HANN.reduce((a, b) => a + b, 0);

/** 各声道取平均得到单声道。 */
function mixdown(pcm: Pcm): Float64Array {
  const n = frameCount(pcm);
  const mono = new Float64Array(n);
  for (const c of pcm.channels) for (let i = 0; i < n; i += 1) mono[i] = (mono[i] as number) + (c[i] as number);
  const scale = 1 / pcm.channels.length;
  for (let i = 0; i < n; i += 1) mono[i] = (mono[i] as number) * scale;
  return mono;
}

/**
 * STFT 的功率谱：每帧 `STFT_WINDOW / 2 + 1` 个频点，已按窗的相干增益归一（满幅正弦的峰值频点功率为 1）。
 * 不足一窗补零成一帧；帧 i 覆盖样本 `[i * STFT_HOP, i * STFT_HOP + STFT_WINDOW)`，末帧补零。
 */
export function stftPower(pcm: Pcm): Float64Array[] {
  checkPcm(pcm);
  const mono = mixdown(pcm);
  const n = mono.length;
  const frames = Math.max(1, Math.ceil((n - STFT_WINDOW) / STFT_HOP) + 1);
  const scale = 2 / HANN_SUM;
  const out: Float64Array[] = [];
  const re = new Float64Array(STFT_WINDOW);
  const im = new Float64Array(STFT_WINDOW);
  for (let f = 0; f < frames; f += 1) {
    const base = f * STFT_HOP;
    for (let i = 0; i < STFT_WINDOW; i += 1) {
      re[i] = base + i < n ? (mono[base + i] as number) * (HANN[i] as number) : 0;
      im[i] = 0;
    }
    fft(re, im);
    const power = new Float64Array(STFT_WINDOW / 2 + 1);
    for (let k = 0; k < power.length; k += 1) {
      const m = Math.hypot(re[k] as number, im[k] as number) * scale;
      power[k] = m * m;
    }
    out.push(power);
  }
  return out;
}

/** 频带的中心频率：`SPECTROGRAM_MIN_HZ`–`SPECTROGRAM_MAX_HZ` 之间对数等距的 `SPECTROGRAM_BANDS` 个。 */
function bandCenters(): number[] {
  const ratio = SPECTROGRAM_MAX_HZ / SPECTROGRAM_MIN_HZ;
  return Array.from(
    { length: SPECTROGRAM_BANDS },
    (_, b) => SPECTROGRAM_MIN_HZ * ratio ** ((b + 0.5) / SPECTROGRAM_BANDS),
  );
}

/**
 * 声谱：STFT 功率谱 → 对数等距的 64 个频带（带内取最大功率；带内没有频点时取最近的频点）→ 时间方向把相邻帧
 * 按功率平均并成至多 256 列 → dB，取整到 1 dB，夹在 `[SPECTROGRAM_DB_MIN, SPECTROGRAM_DB_MAX]`。
 */
export function spectrogram(pcm: Pcm): Spectrogram {
  const frames = stftPower(pcm);
  const binHz = pcm.sampleRate / STFT_WINDOW;
  const centers = bandCenters();
  const step = (SPECTROGRAM_MAX_HZ / SPECTROGRAM_MIN_HZ) ** (0.5 / SPECTROGRAM_BANDS);
  const bins = frames[0]?.length ?? 0;
  const ranges = centers.map((center) => {
    const lo = Math.ceil(center / step / binHz);
    const hi = Math.min(bins - 1, Math.floor((center * step) / binHz));
    if (hi >= lo) return { lo, hi };
    const nearest = Math.min(bins - 1, Math.round(center / binHz));
    return { lo: nearest, hi: nearest };
  });
  const perFrame = frames.map((power) =>
    ranges.map(({ lo, hi }) => {
      let peak = 0;
      for (let k = lo; k <= hi; k += 1) peak = Math.max(peak, power[k] as number);
      return peak;
    }),
  );
  const group = Math.ceil(perFrame.length / SPECTROGRAM_MAX_COLUMNS);
  const columns = Math.ceil(perFrame.length / group);
  const db = centers.map(() => new Array<number>(columns).fill(0));
  const times: number[] = [];
  for (let c = 0; c < columns; c += 1) {
    const from = c * group;
    const to = Math.min(perFrame.length, from + group);
    for (let b = 0; b < centers.length; b += 1) {
      let sum = 0;
      for (let f = from; f < to; f += 1) sum += (perFrame[f] as number[])[b] as number;
      const level = sum === 0 ? SPECTROGRAM_DB_MIN : 10 * Math.log10(sum / (to - from));
      (db[b] as number[])[c] = Math.min(SPECTROGRAM_DB_MAX, Math.max(SPECTROGRAM_DB_MIN, Math.round(level)));
    }
    // 帧 f 的窗中心在 f * HOP + WINDOW / 2；一列取它所含帧中心的中点。
    const center = ((from + to - 1) / 2) * STFT_HOP + STFT_WINDOW / 2;
    times.push(Math.round((center * 1000) / pcm.sampleRate));
  }
  return { times_ms: times, frequencies_hz: centers.map(Math.round), db };
}
