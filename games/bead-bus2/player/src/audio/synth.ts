// WebAudio 合成的占位音（B2-0018 §5）：十几个振荡器与噪声包络，没有素材文件，不用 AudioWorklet，也不提取或复用任何
// 竞品音频。移植方按槽换素材时，这个文件整体丢弃。只用到 OscillatorNode、BufferSource、BiquadFilter、Gain。
import type { SfxCall } from "../learn/sfx-slots.ts";

export interface SynthVoice {
  /** 立即（15 ms 内淡出）停掉这一声。 */
  stop(): void;
}

/** 一路声音的搭建环境：自己的总线（淡出停声用）、起点、要在停声时一起停掉的源。 */
interface Rig {
  readonly ctx: AudioContext;
  readonly bus: GainNode;
  readonly t0: number;
  readonly noise: AudioBuffer;
  readonly rng: () => number;
  readonly sources: AudioScheduledSourceNode[];
  /** 只量时长、不搭节点（发声管理要先知道时长才能决定响不响）。 */
  readonly dry?: boolean;
}

interface ToneSpec {
  readonly type?: OscillatorType;
  readonly f0: number;
  readonly f1?: number;
  readonly at?: number;
  readonly dur: number;
  readonly gain: number;
  readonly attack?: number;
}

/** 一个音：频率可以滑动，增益 attack 后指数衰减到 0。 */
function tone(rig: Rig, spec: ToneSpec): void {
  if (rig.dry === true) return;
  const { ctx, bus, t0 } = rig;
  const at = t0 + (spec.at ?? 0);
  const osc = ctx.createOscillator();
  osc.type = spec.type ?? "sine";
  osc.frequency.setValueAtTime(spec.f0, at);
  if (spec.f1 !== undefined) osc.frequency.exponentialRampToValueAtTime(spec.f1, at + spec.dur);
  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, at);
  env.gain.exponentialRampToValueAtTime(spec.gain, at + (spec.attack ?? 0.004));
  env.gain.exponentialRampToValueAtTime(0.0001, at + spec.dur);
  osc.connect(env).connect(bus);
  osc.start(at);
  osc.stop(at + spec.dur + 0.02);
  rig.sources.push(osc);
}

interface NoiseSpec {
  readonly filter: BiquadFilterType;
  readonly f0: number;
  readonly f1?: number;
  readonly q?: number;
  readonly at?: number;
  readonly dur: number;
  readonly gain: number;
}

/** 一段滤波噪声：滤波频率可以滑动。 */
function noise(rig: Rig, spec: NoiseSpec): void {
  if (rig.dry === true) return;
  const { ctx, bus, t0 } = rig;
  const at = t0 + (spec.at ?? 0);
  const src = ctx.createBufferSource();
  src.buffer = rig.noise;
  const filter = ctx.createBiquadFilter();
  filter.type = spec.filter;
  filter.Q.value = spec.q ?? 1;
  filter.frequency.setValueAtTime(spec.f0, at);
  if (spec.f1 !== undefined) filter.frequency.exponentialRampToValueAtTime(spec.f1, at + spec.dur);
  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, at);
  env.gain.exponentialRampToValueAtTime(spec.gain, at + Math.min(0.01, spec.dur / 3));
  env.gain.exponentialRampToValueAtTime(0.0001, at + spec.dur);
  src.connect(filter).connect(env).connect(bus);
  src.start(at, rig.rng() * 0.5);
  src.stop(at + spec.dur + 0.02);
  rig.sources.push(src);
}

/** 持续的颗粒行驶声：循环噪声 + 慢速颤动，直到被停掉。 */
function driveLoop(rig: Rig): void {
  if (rig.dry === true) return;
  const { ctx, bus, t0 } = rig;
  const src = ctx.createBufferSource();
  src.buffer = rig.noise;
  src.loop = true;
  const filter = ctx.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.value = 520;
  filter.Q.value = 0.8;
  const level = ctx.createGain();
  level.gain.value = 0.3;
  const lfo = ctx.createOscillator();
  lfo.frequency.value = 17;
  const depth = ctx.createGain();
  depth.gain.value = 0.12;
  lfo.connect(depth).connect(level.gain);
  src.connect(filter).connect(level).connect(bus);
  src.start(t0);
  lfo.start(t0);
  rig.sources.push(src, lfo);
}

/** 一串音：每个频率一个音，`spec` 给出该音除起始频率外的参数。 */
function notes(rig: Rig, freqs: readonly number[], spec: (f: number, i: number) => Omit<ToneSpec, "f0">): void {
  for (const [i, f] of freqs.entries()) tone(rig, { f0: f, ...spec(f, i) });
}

const CHORD = [523.25, 659.25, 783.99, 1046.5];

type Recipe = (rig: Rig, variant: string | undefined) => number | null;

const RECIPES: Record<string, Recipe> = {
  "sfx.tap": (rig) => {
    noise(rig, { filter: "bandpass", f0: 4200, q: 1.4, dur: 0.05, gain: 0.9 });
    return 60;
  },
  "sfx.drive": (rig) => {
    driveLoop(rig);
    return null;
  },
  "sfx.board": (rig) => {
    // 音高在 ±2 个半音内小幅随机（随机器的种子固定，所以每局一样）。
    const f = 1568 * 2 ** ((rig.rng() * 4 - 2) / 12);
    tone(rig, { f0: f, dur: 0.06, gain: 0.6 });
    tone(rig, { f0: f * 2, dur: 0.04, gain: 0.15 });
    return 60;
  },
  "sfx.full": (rig) => {
    notes(rig, CHORD, (_, i) => ({ type: "triangle", at: i * 0.012, dur: 0.5, gain: 0.5, attack: 0.006 }));
    noise(rig, { filter: "highpass", f0: 6000, dur: 0.12, gain: 0.25 });
    return 520;
  },
  "sfx.depart": (rig) => {
    noise(rig, { filter: "bandpass", f0: 260, f1: 900, q: 0.9, dur: 0.25, gain: 0.8 });
    return 250;
  },
  "sfx.reject": (rig) => {
    tone(rig, { type: "triangle", f0: 150, f1: 90, dur: 0.08, gain: 0.8 });
    return 80;
  },
  "sfx.reveal": (rig) => {
    tone(rig, { type: "triangle", f0: 520, f1: 1040, dur: 0.12, gain: 0.6 });
    return 120;
  },
  "sfx.pair_link": (rig) => {
    noise(rig, { filter: "bandpass", f0: 2600, q: 2, dur: 0.02, gain: 0.7 });
    noise(rig, { filter: "bandpass", f0: 3100, q: 2, at: 0.05, dur: 0.02, gain: 0.7 });
    return 90;
  },
  "sfx.counter": (rig, variant) => {
    if (variant === "freeze") tone(rig, { f0: 1900, dur: 0.03, gain: 0.5 });
    else tone(rig, { type: "triangle", f0: 880, dur: 0.03, gain: 0.5 });
    return 30;
  },
  "sfx.break": (rig, variant) => {
    if (variant === "freeze") {
      noise(rig, { filter: "highpass", f0: 3200, dur: 0.25, gain: 0.7 });
      tone(rig, { f0: 2400, f1: 1200, dur: 0.15, gain: 0.3 });
    } else {
      noise(rig, { filter: "lowpass", f0: 900, f1: 300, dur: 0.25, gain: 0.8 });
      tone(rig, { type: "triangle", f0: 220, f1: 110, dur: 0.25, gain: 0.4 });
    }
    return 250;
  },
  "sfx.tool": (rig, variant) => {
    switch (variant) {
      case "pick-in":
        tone(rig, { type: "square", f0: 300, f1: 900, dur: 0.12, gain: 0.3 });
        return 120;
      case "pick-out":
        tone(rig, { type: "square", f0: 900, f1: 300, dur: 0.12, gain: 0.3 });
        return 120;
      case "shuffle":
        for (let i = 0; i < 6; i++)
          tone(rig, { f0: 700 + rig.rng() * 900, at: i * 0.04, dur: 0.03, gain: 0.4, type: "triangle" });
        return 270;
      case "sixth":
        notes(rig, [392, 493.88, 587.33], (_, i) => ({ type: "triangle", at: i * 0.08, dur: 0.12, gain: 0.5 }));
        return 300;
      default:
        throw new Error(`synth: unknown sfx.tool variant ${variant}`);
    }
  },
  "sfx.popup": (rig, variant) => {
    if (variant === "offer") {
      notes(rig, [330, 440, 554.37], (_, i) => ({ type: "triangle", at: i * 0.08, dur: 0.24, gain: 0.5 }));
      return 400;
    }
    notes(rig, [523.25, 659.25, 783.99], () => ({ dur: 0.3, gain: 0.35 }));
    return 300;
  },
  "sfx.end": (rig, variant) => {
    if (variant === "win") {
      notes(rig, CHORD, (_, i) => ({ type: "triangle", at: i * 0.12, dur: 0.18, gain: 0.5 }));
      notes(rig, CHORD, () => ({ type: "triangle", at: 0.5, dur: 0.5, gain: 0.3 }));
      return 1000;
    }
    notes(rig, [440, 370, 311.13], (f, i) => ({ type: "sawtooth", f1: f * 0.8, at: i * 0.22, dur: 0.3, gain: 0.25 }));
    tone(rig, { type: "triangle", f0: 220, f1: 110, at: 0.66, dur: 0.34, gain: 0.45 });
    return 1000;
  },
};

/**
 * 音色套（B2-0018 §5：二创可以加少量变体）。`workshop` 只换三个槽的配方，其余沿用：
 * 木质的「嗒」（点车）、熨斗的「嘶」（离场，对应车被推去熨烫台）、柔和的满载铃音。
 */
const WORKSHOP_RECIPES: Record<string, Recipe> = {
  "sfx.tap": (rig) => {
    noise(rig, { filter: "bandpass", f0: 1700, q: 5, dur: 0.04, gain: 0.9 });
    tone(rig, { f0: 620, f1: 340, dur: 0.05, gain: 0.5 });
    return 60;
  },
  "sfx.depart": (rig) => {
    noise(rig, { filter: "highpass", f0: 3200, f1: 7000, q: 0.7, dur: 0.25, gain: 0.45 });
    noise(rig, { filter: "lowpass", f0: 500, f1: 200, dur: 0.2, gain: 0.35 });
    return 250;
  },
  "sfx.full": (rig) => {
    notes(rig, CHORD, (_, i) => ({ type: "sine", at: i * 0.014, dur: 0.55, gain: 0.5, attack: 0.006 }));
    notes(rig, CHORD, (f, i) => ({ type: "sine", f0: f * 2, at: i * 0.014, dur: 0.18, gain: 0.12 }));
    return 560;
  },
};

export type Timbre = "plain" | "workshop";

const KITS: Record<Timbre, Record<string, Recipe>> = {
  plain: RECIPES,
  workshop: { ...RECIPES, ...WORKSHOP_RECIPES },
};

function recipeOf(timbre: Timbre, id: string): Recipe {
  const recipe = KITS[timbre][id];
  if (recipe === undefined) throw new Error(`synth: no recipe for ${id}`);
  return recipe;
}

/** 噪声缓冲（0.5 s 白噪声，所有声音共用）。 */
export function noiseBuffer(ctx: AudioContext, rng: () => number): AudioBuffer {
  const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.5), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = rng() * 2 - 1;
  return buffer;
}

/** 这一声的时长（ms，持续音为 null），不发声。 */
export function durationMs(call: SfxCall, timbre: Timbre = "plain"): number | null {
  return recipeOf(timbre, call.id)({ dry: true, rng: () => 0 } as unknown as Rig, call.variant);
}

/** 按槽合成一声，连到 `out`；`gain` 是线性增益。 */
export function synthesize(
  ctx: AudioContext,
  out: AudioNode,
  call: SfxCall,
  gain: number,
  noiseBuf: AudioBuffer,
  rng: () => number,
  timbre: Timbre = "plain",
): SynthVoice {
  const recipe = recipeOf(timbre, call.id);
  const bus = ctx.createGain();
  bus.gain.value = gain;
  bus.connect(out);
  const rig: Rig = { ctx, bus, t0: ctx.currentTime, noise: noiseBuf, rng, sources: [] };
  recipe(rig, call.variant);
  const last = rig.sources[rig.sources.length - 1];
  if (last !== undefined) last.onended = () => bus.disconnect();
  return {
    stop() {
      const now = ctx.currentTime;
      bus.gain.cancelScheduledValues(now);
      bus.gain.setValueAtTime(bus.gain.value, now);
      bus.gain.linearRampToValueAtTime(0, now + 0.015);
      for (const source of rig.sources) source.stop(now + 0.02);
    },
  };
}
