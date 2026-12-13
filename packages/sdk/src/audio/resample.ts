// 重采样（ADR-0042 §7「规整」）：多相窗函数 sinc，自写（ADR-0004「音频依赖」：只有「任意采样率到 48 kHz」一种用法）。
// 输入、输出采样率的最大公约数为 g，上采样 L = out/g、下采样 M = in/g；每个输出样本落在输入的某一相位上，各相位的
// 核预先算好。截止频率取两者奈奎斯特频率的较小者再乘 0.95，Blackman 窗、半宽 32 个输入样本（降采样时按比例加宽）。
// 浮点运算顺序固定，同输入同输出。
import { checkPcm, type Pcm } from "./pcm.ts";

const HALF_TAPS = 32;
const ROLLOFF = 0.95;

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

function sinc(x: number): number {
  if (x === 0) return 1;
  const px = Math.PI * x;
  return Math.sin(px) / px;
}

function blackman(x: number, half: number): number {
  // x ∈ [-half, half]
  const t = (x + half) / (2 * half);
  return 0.42 - 0.5 * Math.cos(2 * Math.PI * t) + 0.08 * Math.cos(4 * Math.PI * t);
}

/** 一条声道重采样；输出长度为 ⌈输入长度 × out / in⌉。 */
function resampleChannel(input: Float32Array, from: number, to: number): Float32Array {
  const g = gcd(from, to);
  const up = to / g;
  const down = from / g;
  const cutoff = Math.min(1, to / from) * ROLLOFF;
  const half = Math.ceil(HALF_TAPS / Math.min(1, to / from));
  const width = 2 * half;
  // kernels[phase][k]：输出位置相对输入整数位置的偏移为 phase / up，取输入 base - half + 1 + k。
  const kernels = new Float64Array(up * width);
  for (let phase = 0; phase < up; phase += 1) {
    const frac = phase / up;
    let sum = 0;
    for (let k = 0; k < width; k += 1) {
      const offset = k - half + 1 - frac;
      const w = Math.abs(offset) <= half ? blackman(offset, half) : 0;
      const value = cutoff * sinc(cutoff * offset) * w;
      kernels[phase * width + k] = value;
      sum += value;
    }
    // 直流增益归一，避免各相位增益不一造成的纹波。
    for (let k = 0; k < width; k += 1) kernels[phase * width + k] = (kernels[phase * width + k] as number) / sum;
  }
  const length = Math.ceil((input.length * up) / down);
  const out = new Float32Array(length);
  for (let n = 0; n < length; n += 1) {
    const position = n * down;
    const base = Math.floor(position / up);
    const phase = position - base * up;
    const kernel = phase * width;
    let acc = 0;
    const first = base - half + 1;
    for (let k = 0; k < width; k += 1) {
      const i = first + k;
      if (i < 0 || i >= input.length) continue;
      acc += (input[i] as number) * (kernels[kernel + k] as number);
    }
    out[n] = acc;
  }
  return out;
}

/** 把 PCM 重采样到 `sampleRate`；采样率相同时原样返回。 */
export function resample(pcm: Pcm, sampleRate: number): Pcm {
  checkPcm(pcm);
  if (pcm.sampleRate === sampleRate) return pcm;
  return { sampleRate, channels: pcm.channels.map((c) => resampleChannel(c, pcm.sampleRate, sampleRate)) };
}
