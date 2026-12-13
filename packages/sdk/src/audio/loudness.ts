// 响度与真峰值（ADR-0042 §8）：ITU-R BS.1770-4 / EBU R128 积分响度与 4 倍过采样真峰值。纯 TS、确定性。
// K 加权两级双二阶的系数按采样率由模拟原型推出（同 libebur128），所以不限于 48 kHz。
import { checkPcm, frameCount, type Pcm } from "./pcm.ts";

const BLOCK_SECONDS = 0.4;
const STEP_SECONDS = 0.1;
const ABSOLUTE_GATE = -70;
const RELATIVE_GATE = -10;

interface Biquad {
  readonly b0: number;
  readonly b1: number;
  readonly b2: number;
  readonly a1: number;
  readonly a2: number;
}

function kWeighting(rate: number): readonly [Biquad, Biquad] {
  // 第一级：高架（头部效应）
  let f0 = 1681.974450955533;
  const gain = 3.999843853973347;
  let q = 0.7071752369554196;
  let k = Math.tan((Math.PI * f0) / rate);
  const vh = 10 ** (gain / 20);
  const vb = vh ** 0.4996667741545416;
  let a0 = 1 + k / q + k * k;
  const shelf = {
    b0: (vh + (vb * k) / q + k * k) / a0,
    b1: (2 * (k * k - vh)) / a0,
    b2: (vh - (vb * k) / q + k * k) / a0,
    a1: (2 * (k * k - 1)) / a0,
    a2: (1 - k / q + k * k) / a0,
  };
  // 第二级：高通（RLB）
  f0 = 38.13547087602444;
  q = 0.5003270373238773;
  k = Math.tan((Math.PI * f0) / rate);
  a0 = 1 + k / q + k * k;
  const highpass = { b0: 1, b1: -2, b2: 1, a1: (2 * (k * k - 1)) / a0, a2: (1 - k / q + k * k) / a0 };
  return [shelf, highpass];
}

function filter(signal: Float32Array | Float64Array, f: Biquad): Float64Array {
  const out = new Float64Array(signal.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < signal.length; i += 1) {
    const x = signal[i] as number;
    const y = f.b0 * x + f.b1 * x1 + f.b2 * x2 - f.a1 * y1 - f.a2 * y2;
    out[i] = y;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
  }
  return out;
}

const toLufs = (meanSquare: number) => -0.691 + 10 * Math.log10(meanSquare);

/**
 * 积分响度（LUFS）。不足 400 ms 的补静音到 400 ms 再量（短音效也有读数，同 gaa）；
 * 所有块都低于绝对门限（全静音或近乎静音）时为 `-Infinity`，由调用方当作失败。
 * 声道权重：左右（或单声道）都是 1。
 */
export function integratedLoudness(pcm: Pcm): number {
  checkPcm(pcm);
  const rate = pcm.sampleRate;
  const block = Math.round(BLOCK_SECONDS * rate);
  const step = Math.round(STEP_SECONDS * rate);
  const frames = Math.max(frameCount(pcm), block);
  const [shelf, highpass] = kWeighting(rate);
  const weighted = pcm.channels.map((channel) => {
    const padded = new Float32Array(frames);
    padded.set(channel);
    return filter(filter(padded, shelf), highpass);
  });
  // 前缀平方和，块均方 O(1)。
  const prefix = weighted.map((w) => {
    const p = new Float64Array(w.length + 1);
    for (let i = 0; i < w.length; i += 1) p[i + 1] = (p[i] as number) + (w[i] as number) * (w[i] as number);
    return p;
  });
  const blocks: number[] = [];
  for (let start = 0; start + block <= frames; start += step) {
    let sum = 0;
    for (const p of prefix) sum += ((p[start + block] as number) - (p[start] as number)) / block;
    blocks.push(sum);
  }
  const absolute = blocks.filter((z) => z > 0 && toLufs(z) > ABSOLUTE_GATE);
  if (absolute.length === 0) return Number.NEGATIVE_INFINITY;
  const relative = toLufs(absolute.reduce((a, z) => a + z, 0) / absolute.length) + RELATIVE_GATE;
  const gated = absolute.filter((z) => toLufs(z) > relative);
  return toLufs(gated.reduce((a, z) => a + z, 0) / gated.length);
}

// 4 倍过采样的多相 FIR（窗函数 sinc，每相 12 抽头），各相位增益归一。
const OVERSAMPLE = 4;
const TP_TAPS = 12;
const TP_KERNELS: readonly Float64Array[] = Array.from({ length: OVERSAMPLE }, (_, phase) => {
  const kernel = new Float64Array(TP_TAPS);
  const half = TP_TAPS / 2;
  let sum = 0;
  for (let k = 0; k < TP_TAPS; k += 1) {
    const x = k - half + 1 - phase / OVERSAMPLE;
    const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
    const t = (x + half) / (2 * half);
    const window = 0.42 - 0.5 * Math.cos(2 * Math.PI * t) + 0.08 * Math.cos(4 * Math.PI * t);
    kernel[k] = sinc * window;
    sum += kernel[k] as number;
  }
  for (let k = 0; k < TP_TAPS; k += 1) kernel[k] = (kernel[k] as number) / sum;
  return kernel;
});

/** 真峰值（dBTP）：4 倍过采样后的最大绝对值；全静音为 `-Infinity`。 */
export function truePeak(pcm: Pcm): number {
  checkPcm(pcm);
  let peak = 0;
  const half = TP_TAPS / 2;
  for (const channel of pcm.channels) {
    const n = channel.length;
    for (let i = 0; i < n; i += 1) {
      const s = Math.abs(channel[i] as number);
      if (s > peak) peak = s;
      for (let phase = 1; phase < OVERSAMPLE; phase += 1) {
        const kernel = TP_KERNELS[phase] as Float64Array;
        let acc = 0;
        const first = i - half + 1;
        for (let k = 0; k < TP_TAPS; k += 1) {
          const j = first + k;
          if (j < 0 || j >= n) continue;
          acc += (channel[j] as number) * (kernel[k] as number);
        }
        const a = Math.abs(acc);
        if (a > peak) peak = a;
      }
    }
  }
  return peak > 0 ? 20 * Math.log10(peak) : Number.NEGATIVE_INFINITY;
}
