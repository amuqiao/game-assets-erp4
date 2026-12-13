// 音频样本的内存形状与量法（ADR-0042 §7、§8）：平面存放的浮点 PCM，样本值在 [-1, 1]。纯 TS、确定性。

/** 平面 PCM：每个声道一条 `Float32Array`，长度相同。 */
export interface Pcm {
  readonly sampleRate: number;
  readonly channels: readonly Float32Array[];
}

/** 规范格式的采样率（48 kHz 16 位 PCM WAV，ADR-0042 §8）；合成的默认采样率也取它。 */
export const CANONICAL_SAMPLE_RATE = 48_000;

/** 帧数（每声道样本数）。 */
export function frameCount(pcm: Pcm): number {
  return pcm.channels[0]?.length ?? 0;
}

export function durationSeconds(pcm: Pcm): number {
  return frameCount(pcm) / pcm.sampleRate;
}

/** 声道数与长度一致、采样率合法，否则抛 RangeError（工序的入口检查）。 */
export function checkPcm(pcm: Pcm): void {
  if (!Number.isInteger(pcm.sampleRate) || pcm.sampleRate < 8_000 || pcm.sampleRate > 192_000)
    throw new RangeError(`sample rate ${pcm.sampleRate} is outside 8000–192000`);
  if (pcm.channels.length < 1 || pcm.channels.length > 2)
    throw new RangeError(`expected 1 or 2 channels, got ${pcm.channels.length}`);
  const length = frameCount(pcm);
  if (pcm.channels.some((c) => c.length !== length)) throw new RangeError("channels differ in length");
}

/** 自查读数：时长、峰值与均方根（dBFS，静音为 -Infinity）、是否削顶（有样本到 ±1）。 */
export interface AudioMeasure {
  readonly sample_rate: number;
  readonly channels: number;
  readonly frames: number;
  readonly duration_seconds: number;
  readonly peak_dbfs: number;
  readonly rms_dbfs: number;
  readonly clipped_samples: number;
}

const dbfs = (linear: number) => (linear > 0 ? 20 * Math.log10(linear) : Number.NEGATIVE_INFINITY);

export function measurePcm(pcm: Pcm): AudioMeasure {
  checkPcm(pcm);
  let peak = 0;
  let sumSquares = 0;
  let clipped = 0;
  for (const channel of pcm.channels)
    for (const sample of channel) {
      const magnitude = Math.abs(sample);
      if (magnitude > peak) peak = magnitude;
      if (magnitude >= 1) clipped += 1;
      sumSquares += sample * sample;
    }
  const samples = frameCount(pcm) * pcm.channels.length;
  return {
    sample_rate: pcm.sampleRate,
    channels: pcm.channels.length,
    frames: frameCount(pcm),
    duration_seconds: durationSeconds(pcm),
    peak_dbfs: dbfs(peak),
    rms_dbfs: samples === 0 ? Number.NEGATIVE_INFINITY : dbfs(Math.sqrt(sumSquares / samples)),
    clipped_samples: clipped,
  };
}
