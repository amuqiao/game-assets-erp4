// 截取与循环（ADR-0042 §7「工序」）：按乐句截取短乐、循环交叉淡化。经验来自 gaa 的 `cut_phrase`、`loop_crossfade`。
import { seam } from "./measure.ts";
import { checkPcm, frameCount, type Pcm } from "./pcm.ts";

export const AUDIO_TRIM_PROCESS = Object.freeze({ id: "audio_trim_phrase", version: 1 });
export const AUDIO_LOOP_PROCESS = Object.freeze({ id: "audio_loop_crossfade", version: 1 });

const SEARCH_WINDOW_MS = 50;
const SEARCH_STEP_MS = 10;
const FADE_IN_MS = 5;

export interface TrimOptions {
  readonly start_ms: number;
  /** 目标长度；截断点落在它的 0.7–1.0 倍之间能量最低的 50 ms 处。 */
  readonly length_ms: number;
  readonly fade_ms: number;
}

export interface TrimReadings {
  readonly start_ms: number;
  readonly cut_ms: number;
  readonly fade_ms: number;
}

const frames = (ms: number, rate: number) => Math.round((ms * rate) / 1000);

function energy(pcm: Pcm, from: number, to: number): number {
  let sum = 0;
  for (const c of pcm.channels) for (let i = from; i < to; i += 1) sum += (c[i] as number) * (c[i] as number);
  return sum;
}

/** 从 `start_ms` 起取一段：在目标长度的 0.7–1.0 倍间找能量最低的 50 ms，截在它的中点，尾部淡出、开头 5 ms 淡入。 */
export function trimPhrase(pcm: Pcm, options: TrimOptions): { pcm: Pcm; readings: TrimReadings } {
  checkPcm(pcm);
  const rate = pcm.sampleRate;
  const n = frameCount(pcm);
  const start = Math.min(frames(options.start_ms, rate), n);
  const target = Math.min(frames(options.length_ms, rate), n - start);
  if (target <= 0) throw new RangeError("trim range is empty");
  const window = frames(SEARCH_WINDOW_MS, rate);
  const step = Math.max(1, frames(SEARCH_STEP_MS, rate));
  let cut = start + target;
  let best = Number.POSITIVE_INFINITY;
  for (let at = start + Math.floor(0.7 * target); at + window <= start + target; at += step) {
    const e = energy(pcm, at, at + window);
    if (e < best) {
      best = e;
      cut = at + Math.floor(window / 2);
    }
  }
  const length = cut - start;
  const fade = Math.min(frames(options.fade_ms, rate), length);
  const fadeIn = Math.min(frames(FADE_IN_MS, rate), length);
  const channels = pcm.channels.map((c) => {
    const out = c.slice(start, cut);
    for (let i = 0; i < fadeIn; i += 1) out[i] = (out[i] as number) * (i / fadeIn);
    for (let i = 0; i < fade; i += 1)
      out[length - fade + i] = (out[length - fade + i] as number) * (1 - (i + 1) / fade);
    return out;
  });
  return {
    pcm: { sampleRate: rate, channels },
    readings: {
      start_ms: Math.round((start * 1000) / rate),
      cut_ms: Math.round((cut * 1000) / rate),
      fade_ms: Math.round((fade * 1000) / rate),
    },
  };
}

export interface LoopReadings {
  readonly crossfade_ms: number;
  readonly seam_level_db_before: number;
  readonly seam_jump_before: number;
  readonly seam_level_db_after: number;
  readonly seam_jump_after: number;
}

/** 等功率交叉淡化：把最后 `crossfade_ms` 叠进开头，输出短这么多；循环播放时首尾可接。 */
export function loopCrossfade(pcm: Pcm, crossfadeMs: number): { pcm: Pcm; readings: LoopReadings } {
  checkPcm(pcm);
  const rate = pcm.sampleRate;
  const n = frameCount(pcm);
  const fade = frames(crossfadeMs, rate);
  if (fade <= 0 || fade * 2 > n) throw new RangeError(`crossfade ${crossfadeMs} ms does not fit in ${n} frames`);
  const before = seam(pcm);
  const length = n - fade;
  const channels = pcm.channels.map((c) => {
    const out = c.slice(0, length);
    for (let i = 0; i < fade; i += 1) {
      const t = i / fade;
      out[i] = (c[i] as number) * Math.sqrt(t) + (c[length + i] as number) * Math.sqrt(1 - t);
    }
    return out;
  });
  const result = { sampleRate: rate, channels };
  const after = seam(result);
  return {
    pcm: result,
    readings: {
      crossfade_ms: Math.round((fade * 1000) / rate),
      seam_level_db_before: before.level_db,
      seam_jump_before: before.jump,
      seam_level_db_after: after.level_db,
      seam_jump_after: after.jump,
    },
  };
}

export const AUDIO_SELECTION_PROCESS = Object.freeze({ id: "audio_select_range", version: 1 });
export interface AudioSelection {
  readonly start_ms: number;
  readonly end_ms: number;
  readonly fade_in_ms: number;
  readonly fade_out_ms: number;
}

/** 手工指定 [A,B)，已按目标采样率对齐。淡入和淡出只改选区内的振幅。 */
export function selectAudio(pcm: Pcm, selection: AudioSelection): Pcm {
  checkPcm(pcm);
  const { start_ms: a, end_ms: b, fade_in_ms: attack, fade_out_ms: release } = selection;
  const rate = pcm.sampleRate;
  const start = frames(a, rate);
  const end = frames(b, rate);
  const head = frames(attack, rate);
  const tail = frames(release, rate);
  if (
    ![a, b, attack, release].every(Number.isSafeInteger) ||
    a < 0 ||
    end <= start ||
    end > frameCount(pcm) ||
    attack < 0 ||
    release < 0 ||
    head + tail > end - start
  )
    throw new RangeError("选区超出音源或淡入淡出相互重叠");
  return {
    sampleRate: rate,
    channels: pcm.channels.map((channel) => {
      const samples = channel.slice(start, end);
      for (let i = 0; i < head; i++) samples[i] = ((samples[i] as number) * i) / head;
      for (let i = 0; i < tail; i++) {
        const k = samples.length - i - 1;
        samples[k] = ((samples[k] as number) * i) / tail;
      }
      return samples;
    }),
  };
}
