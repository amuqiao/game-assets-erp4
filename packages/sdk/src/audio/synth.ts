// 本地合成（ADR-0042 §7「工序」）：把 gaa 的确定性分层合成器（`app/audio/synth.py`）移植成 TS。一段声音是若干层
// 叠加，再可选一个短房间混响；每层 = 声源（振荡器、噪声、点火脉冲串、FM、加法泛音）+ 音高曲线与颤音 + 起音-保持-衰减
// 包络与震音 + 可选扫频双二阶滤波 + 软饱和、增益、声像。机械声（引擎、刹车、撞击）与音调提示音（铃、和弦）出自同一
// 免费通道。纯函数、确定性：随机数只来自 `seed`（mulberry32），同配方同样本。与 gaa 的 numpy 随机数不同源，所以噪声
// 层的样本与 gaa 不逐位相同，参数含义与取值范围相同。
import { z } from "zod";
import { CANONICAL_SAMPLE_RATE, type Pcm } from "./pcm.ts";

export const SYNTH_SOURCES = ["sine", "triangle", "square", "saw", "noise", "pulse", "fm", "partials"] as const;
export const SYNTH_FILTERS = ["lowpass", "highpass", "bandpass"] as const;
export const PITCH_CURVES = ["linear", "exponential"] as const;

export const AUDIO_SYNTH_PROCESS = Object.freeze({ id: "audio_synth", version: 1 });

/** 一层（取值范围与 gaa `AudioSynthesisLayer` 相同）。 */
export const SynthLayer = z
  .strictObject({
    source: z.enum(SYNTH_SOURCES),
    start_seconds: z.number().min(0).max(10).default(0),
    duration_seconds: z.number().gt(0).max(10).default(0.5),
    frequency_hz: z.number().min(10).max(16_000).default(440),
    frequency_end_hz: z.number().min(10).max(16_000).nullable().default(null),
    pitch_curve: z.enum(PITCH_CURVES).default("exponential"),
    vibrato_hz: z.number().min(0).max(60).default(0),
    vibrato_cents: z.number().min(0).max(1200).default(0),
    pulse_width: z.number().min(0.01).max(0.5).default(0.08),
    fm_ratio: z.number().gt(0).max(16).default(2),
    fm_index: z.number().min(0).max(20).default(0),
    /** 加法泛音 `[频率比, 振幅]`；只给 `partials` 声源用，也是它必需的。 */
    partials: z
      .array(z.tuple([z.number().gt(0).max(32), z.number().min(-1).max(1)]))
      .max(16)
      .default([]),
    attack_seconds: z.number().min(0).max(5).default(0.005),
    hold_seconds: z.number().min(0).max(10).default(0),
    decay_seconds: z.number().min(0).max(10).default(0.3),
    tremolo_hz: z.number().min(0).max(60).default(0),
    tremolo_depth: z.number().min(0).max(1).default(0),
    filter: z.enum(SYNTH_FILTERS).nullable().default(null),
    cutoff_hz: z.number().min(20).max(20_000).default(2000),
    cutoff_end_hz: z.number().min(20).max(20_000).nullable().default(null),
    resonance_q: z.number().min(0.1).max(30).default(Math.SQRT1_2),
    drive: z.number().min(0).max(1).default(0),
    gain_db: z.number().min(-60).max(12).default(0),
    pan: z.number().min(-1).max(1).default(0),
  })
  .refine((layer) => (layer.source === "partials") === layer.partials.length > 0, {
    message: "partials are required for, and only for, the `partials` source",
    path: ["partials"],
  });
export type SynthLayer = z.output<typeof SynthLayer>;

/** 一份合成配方：总时长、各层、房间混响量、随机种子；输出双声道。 */
export const SynthRecipe = z.strictObject({
  duration_seconds: z.number().min(0.05).max(10),
  layers: z.array(SynthLayer).min(1).max(16),
  room: z.number().min(0).max(1).default(0),
  seed: z.int().min(0).max(0xffffffff).default(0),
});
export type SynthRecipeInput = z.input<typeof SynthRecipe>;
export type SynthRecipe = z.output<typeof SynthRecipe>;

const RELEASE_SECONDS = 0.005;
const FILTER_BLOCK = 64;
/** 混音后归一到的峰值（与 gaa 相同）。 */
const OUTPUT_PEAK = 0.9;

/** mulberry32：32 位状态，均匀分布 [0, 1)。 */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 标准正态（Box–Muller，每次用两个均匀数）。 */
function gaussian(random: () => number): number {
  const u = 1 - random();
  const v = random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function curve(start: number, end: number, count: number, kind: string): Float64Array {
  const out = new Float64Array(count);
  const last = Math.max(count - 1, 1);
  const exponential = kind === "exponential" && start > 0 && end > 0;
  for (let i = 0; i < count; i += 1) {
    const t = i / last;
    out[i] = exponential ? start * (end / start) ** t : start + (end - start) * t;
  }
  return out;
}

function source(layer: SynthLayer, count: number, rate: number, random: () => number): Float64Array {
  const frequency = curve(layer.frequency_hz, layer.frequency_end_hz ?? layer.frequency_hz, count, layer.pitch_curve);
  const phase = new Float64Array(count);
  let accumulated = 0;
  for (let i = 0; i < count; i += 1) {
    let f = frequency[i] as number;
    if (layer.vibrato_hz > 0 && layer.vibrato_cents > 0)
      f *= 2 ** ((layer.vibrato_cents / 1200) * Math.sin((2 * Math.PI * layer.vibrato_hz * i) / rate));
    accumulated += f / rate;
    phase[i] = accumulated;
  }
  const out = new Float64Array(count);
  const frac = (p: number) => p - Math.floor(p);
  switch (layer.source) {
    case "sine":
      for (let i = 0; i < count; i += 1) out[i] = Math.sin(2 * Math.PI * (phase[i] as number));
      return out;
    case "triangle":
      for (let i = 0; i < count; i += 1) out[i] = 4 * Math.abs(frac(phase[i] as number) - 0.5) - 1;
      return out;
    case "square":
      for (let i = 0; i < count; i += 1) out[i] = frac(phase[i] as number) < 0.5 ? 1 : -1;
      return out;
    case "saw":
      for (let i = 0; i < count; i += 1) out[i] = 2 * frac(phase[i] as number) - 1;
      return out;
    case "noise":
      for (let i = 0; i < count; i += 1) out[i] = random() * 2 - 1;
      return out;
    case "pulse": {
      // 每个周期一个短促衰减的点火脉冲，强度带抖动：引擎点火。
      const width = layer.pulse_width;
      const periods = Math.floor(phase[count - 1] ?? 0) + 2;
      const strength = Array.from({ length: periods }, () => 1 + 0.15 * gaussian(random));
      for (let i = 0; i < count; i += 1) {
        const p = phase[i] as number;
        const f = frac(p);
        const shape = f < width ? Math.sin((Math.PI * f) / width) * (1 - f / width) : 0;
        out[i] = shape * (strength[Math.floor(p)] as number);
      }
      return out;
    }
    case "fm":
      for (let i = 0; i < count; i += 1) {
        const p = phase[i] as number;
        out[i] = Math.sin(2 * Math.PI * p + layer.fm_index * Math.sin(2 * Math.PI * layer.fm_ratio * p));
      }
      return out;
    case "partials": {
      const total = layer.partials.reduce((sum, [, amplitude]) => sum + Math.abs(amplitude), 0);
      for (const [ratio, amplitude] of layer.partials) {
        const offset = random() * 2 * Math.PI;
        for (let i = 0; i < count; i += 1)
          out[i] = (out[i] as number) + amplitude * Math.sin(2 * Math.PI * ratio * (phase[i] as number) + offset);
      }
      for (let i = 0; i < count; i += 1) out[i] = (out[i] as number) / total;
      return out;
    }
  }
}

function envelope(layer: SynthLayer, count: number, rate: number): Float64Array {
  const attack = Math.min(count, Math.round(layer.attack_seconds * rate));
  const hold = Math.min(count - attack, Math.round(layer.hold_seconds * rate));
  const out = new Float64Array(count).fill(1);
  for (let i = 0; i < attack; i += 1) out[i] = attack === 1 ? 0 : i / (attack - 1);
  // 指数衰减：decay_seconds 后约 -43 dB。
  const tau = Math.max(layer.decay_seconds, 1e-3) / 5;
  for (let i = attack + hold; i < count; i += 1) out[i] = Math.exp(-(i - attack - hold) / rate / tau);
  const release = Math.min(count, Math.round(RELEASE_SECONDS * rate));
  for (let i = 0; i < release; i += 1) {
    const at = count - release + i;
    out[at] = (out[at] as number) * (release === 1 ? 0 : 1 - i / (release - 1));
  }
  if (layer.tremolo_hz > 0 && layer.tremolo_depth > 0)
    for (let i = 0; i < count; i += 1)
      out[i] =
        (out[i] as number) *
        (1 - layer.tremolo_depth * 0.5 * (1 + Math.sin((2 * Math.PI * layer.tremolo_hz * i) / rate)));
  return out;
}

/** RBJ 双二阶滤波，截止频率每 64 个样本更新一次系数（扫频）。 */
function biquad(signal: Float64Array, kind: SynthLayer["filter"], cutoff: Float64Array, q: number, rate: number) {
  const out = new Float64Array(signal.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let start = 0; start < signal.length; start += FILTER_BLOCK) {
    const hz = Math.min(Math.max(cutoff[start] as number, 20), rate * 0.45);
    const w = (2 * Math.PI * hz) / rate;
    const alpha = Math.sin(w) / (2 * q);
    const cw = Math.cos(w);
    let [b0, b1, b2] =
      kind === "lowpass"
        ? [(1 - cw) / 2, 1 - cw, (1 - cw) / 2]
        : kind === "highpass"
          ? [(1 + cw) / 2, -(1 + cw), (1 + cw) / 2]
          : [alpha, 0, -alpha];
    const a0 = 1 + alpha;
    b0 /= a0;
    b1 /= a0;
    b2 /= a0;
    const a1 = (-2 * cw) / a0;
    const a2 = (1 - alpha) / a0;
    const end = Math.min(start + FILTER_BLOCK, signal.length);
    for (let i = start; i < end; i += 1) {
      const xi = signal[i] as number;
      const yi = b0 * xi + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1;
      x1 = xi;
      y2 = y1;
      y1 = yi;
      out[i] = yi;
    }
  }
  return out;
}

/** 每声道四个反馈梳状回声，左右声道略微失谐。 */
function room(mix: Float64Array[], amount: number, rate: number): void {
  if (amount <= 0) return;
  for (const [channel, dry] of mix.entries()) {
    const wet = new Float64Array(dry.length);
    for (const [delayMs, gain] of [
      [29.7, 0.42],
      [37.1, 0.38],
      [41.1, 0.35],
      [43.7, 0.33],
    ] as const) {
      const delay = Math.trunc((delayMs * (1 + 0.03 * channel) * rate) / 1000);
      for (let repeat = 1; repeat < 8; repeat += 1) {
        const offset = delay * repeat;
        if (offset >= dry.length) break;
        const g = gain ** repeat;
        for (let i = offset; i < dry.length; i += 1) wet[i] = (wet[i] as number) + (dry[i - offset] as number) * g;
      }
    }
    for (let i = 0; i < dry.length; i += 1) dry[i] = (dry[i] as number) + amount * 0.5 * (wet[i] as number);
  }
}

/** 按配方合成 48 kHz 双声道 PCM（峰值归一到 0.9；全静音时保持静音）；成品由 `conformAudio` 定响度与声道。配方先经 `SynthRecipe` 校验。 */
export function synthesize(input: SynthRecipeInput): Pcm {
  const recipe = SynthRecipe.parse(input);
  const rate = CANONICAL_SAMPLE_RATE;
  const total = Math.round(recipe.duration_seconds * rate);
  const mix = [new Float64Array(total), new Float64Array(total)];
  const random = seededRandom(recipe.seed);
  for (const layer of recipe.layers) {
    const start = Math.round(layer.start_seconds * rate);
    const count = Math.min(Math.round(layer.duration_seconds * rate), total - start);
    if (count <= 0) continue;
    let signal = source(layer, count, rate, random);
    const env = envelope(layer, count, rate);
    for (let i = 0; i < count; i += 1) signal[i] = (signal[i] as number) * (env[i] as number);
    if (layer.filter !== null) {
      const cutoff = curve(layer.cutoff_hz, layer.cutoff_end_hz ?? layer.cutoff_hz, count, "exponential");
      signal = biquad(signal, layer.filter, cutoff, layer.resonance_q, rate);
    }
    if (layer.drive > 0) {
      const k = 1 + 9 * layer.drive;
      const norm = Math.tanh(k);
      for (let i = 0; i < count; i += 1) signal[i] = Math.tanh(k * (signal[i] as number)) / norm;
    }
    const gain = 10 ** (layer.gain_db / 20);
    const left = Math.sqrt((1 - layer.pan) / 2) * gain;
    const right = Math.sqrt((1 + layer.pan) / 2) * gain;
    const [l, r] = mix as [Float64Array, Float64Array];
    for (let i = 0; i < count; i += 1) {
      l[start + i] = (l[start + i] as number) + (signal[i] as number) * left;
      r[start + i] = (r[start + i] as number) + (signal[i] as number) * right;
    }
  }
  room(mix, recipe.room, rate);
  let peak = 0;
  for (const channel of mix) for (const s of channel) peak = Math.max(peak, Math.abs(s));
  const scale = peak > 0 ? OUTPUT_PEAK / peak : 0;
  return { sampleRate: rate, channels: mix.map((c) => Float32Array.from(c, (s) => s * scale)) };
}
