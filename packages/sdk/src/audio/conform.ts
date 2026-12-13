// 规整（ADR-0042 §7「工序」）：把任意来源的 PCM 定成规范格式——重采样到 48 kHz、按产品定声道、截断超长、修首尾静音、
// 按目标响度归一（先线性增益，真峰值超上限时用前视限幅补足，补增益有上限）。参数全部由游戏给（响度目标是游戏令牌）。
// 纯 TS、确定性；解码另由 `decodeAudio` 做（异步），`normalizeAudio` 把两者接起来。
import { AudioError, type AudioFormat, decodeAudio } from "./decode.ts";
import { integratedLoudness, truePeak } from "./loudness.ts";
import { silenceFrames } from "./measure.ts";
import { CANONICAL_SAMPLE_RATE, checkPcm, type Pcm } from "./pcm.ts";
import { resample } from "./resample.ts";

export const AUDIO_NORMALIZE_PROCESS = Object.freeze({ id: "audio_normalize", version: 1 });

export interface ConformOptions {
  /** 成品声道：音效 1（下混），音乐 2（单声道复制成双声道）。 */
  readonly channels: 1 | 2;
  /** 目标积分响度（LUFS）。 */
  readonly target_lufs: number;
  /** 真峰值上限（dBTP），如 -1。 */
  readonly true_peak_ceiling_db: number;
  /** 限幅最多补多少增益（dB）；0 即不限幅、只按真峰值上限降增益。 */
  readonly max_limiter_gain_db: number;
  /** 首尾各保留至多多少静音（毫秒），多出的裁掉。 */
  readonly max_head_silence_ms: number;
  readonly max_tail_silence_ms: number;
  /** 超过即从尾部截断（毫秒）；截断处做 `fade_ms` 淡出。 */
  readonly max_duration_ms: number;
}

export interface ConformReadings {
  readonly source_sample_rate: number;
  readonly source_channels: number;
  /** 增益前（截断与裁静音之后、已重采样与变声道）的积分响度（LUFS）与真峰值（dBTP），保留一位小数；电平尺的「原始」。 */
  readonly source_loudness_lufs: number;
  readonly source_true_peak_db: number;
  readonly truncated_ms: number;
  readonly trimmed_head_ms: number;
  readonly trimmed_tail_ms: number;
  /** 施加的总增益（dB，限幅前）。 */
  readonly gain_db: number;
  /** 其中由限幅补上的部分（dB）；限幅会压掉一部分，最终响度以读数为准。 */
  readonly limiter_gain_db: number;
}

const TRUNCATE_FADE_MS = 50;
const LOOKAHEAD_MS = 5;
const RELEASE_MS = 80;
const LIMITER_ROUNDS = 4;
const LIMITER_TOLERANCE_DB = 0.2;
const lin = (value: number) => 10 ** (value / 20);
const round1 = (v: number) => Math.round(v * 10) / 10;
const ms = (frames: number) => Math.round((frames * 1000) / CANONICAL_SAMPLE_RATE);

function toChannels(pcm: Pcm, count: 1 | 2): Float32Array[] {
  if (pcm.channels.length === count) return pcm.channels.map((c) => c.slice());
  const [first] = pcm.channels as [Float32Array];
  if (count === 2) return [first.slice(), first.slice()];
  const [l, r] = pcm.channels as [Float32Array, Float32Array];
  return [Float32Array.from(l, (s, i) => 0.5 * (s + (r[i] as number)))];
}

/** 前视限幅：任一样本超过 `ceiling` 时，提前 `LOOKAHEAD_MS` 平滑压下增益，再按 `RELEASE_MS` 恢复。 */
function limit(channels: Float32Array[], ceiling: number): void {
  const n = channels[0]?.length ?? 0;
  const ahead = Math.max(1, Math.round((LOOKAHEAD_MS * CANONICAL_SAMPLE_RATE) / 1000));
  const required = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    let peak = 0;
    for (const c of channels) peak = Math.max(peak, Math.abs(c[i] as number));
    required[i] = peak > ceiling ? ceiling / peak : 1;
  }
  // 向前窗口最小值（单调队列）：minAhead[i] = min required[i .. i + ahead - 1]
  const minAhead = new Float64Array(n);
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;
  for (let i = n - 1; i >= 0; i -= 1) {
    while (tail > head && (required[queue[tail - 1] as number] as number) >= (required[i] as number)) tail -= 1;
    queue[tail++] = i;
    while ((queue[head] as number) >= i + ahead) head += 1;
    minAhead[i] = required[queue[head] as number] as number;
  }
  // 再取向后 `ahead` 个的均值：峰值处的增益不高于所需值，压下的过程是一段斜坡。
  const release = 1 - Math.exp(-1 / ((RELEASE_MS * CANONICAL_SAMPLE_RATE) / 1000));
  let sum = 0;
  let env = 1;
  for (let i = 0; i < n; i += 1) {
    sum += minAhead[i] as number;
    if (i >= ahead) sum -= minAhead[i - ahead] as number;
    const target = sum / Math.min(i + 1, ahead);
    env = target < env ? target : env + (target - env) * release;
    for (const c of channels) c[i] = (c[i] as number) * env;
  }
}

/** 把 PCM 定成规范格式；全静音抛 `AUDIO_SILENT`。 */
export function conformAudio(input: Pcm, options: ConformOptions): { pcm: Pcm; readings: ConformReadings } {
  checkPcm(input);
  const pcm48 = resample(input, CANONICAL_SAMPLE_RATE);
  let channels = toChannels(pcm48, options.channels);
  // 截断超长
  const maxFrames = Math.round((options.max_duration_ms * CANONICAL_SAMPLE_RATE) / 1000);
  const total = channels[0]?.length ?? 0;
  let truncated = 0;
  if (total > maxFrames) {
    truncated = total - maxFrames;
    channels = channels.map((c) => c.slice(0, maxFrames));
    const fade = Math.min(maxFrames, Math.round((TRUNCATE_FADE_MS * CANONICAL_SAMPLE_RATE) / 1000));
    for (const c of channels)
      for (let i = 0; i < fade; i += 1)
        c[maxFrames - fade + i] = (c[maxFrames - fade + i] as number) * (1 - (i + 1) / fade);
  }
  // 修首尾静音
  const silence = silenceFrames({ sampleRate: CANONICAL_SAMPLE_RATE, channels });
  const n = channels[0]?.length ?? 0;
  if (silence.head >= n) throw new AudioError("AUDIO_SILENT", "audio is silent");
  const keepHead = Math.round((options.max_head_silence_ms * CANONICAL_SAMPLE_RATE) / 1000);
  const keepTail = Math.round((options.max_tail_silence_ms * CANONICAL_SAMPLE_RATE) / 1000);
  const cutHead = Math.max(0, silence.head - keepHead);
  const cutTail = Math.max(0, silence.tail - keepTail);
  channels = channels.map((c) => c.slice(cutHead, n - cutTail));
  // 响度
  const trimmed = { sampleRate: CANONICAL_SAMPLE_RATE, channels };
  const loudness = integratedLoudness(trimmed);
  if (!Number.isFinite(loudness)) throw new AudioError("AUDIO_SILENT", "audio is silent");
  const wanted = options.target_lufs - loudness;
  const peak = truePeak(trimmed);
  const linear = Math.min(wanted, options.true_peak_ceiling_db - peak);
  const scale = lin(linear);
  for (const c of channels) for (let i = 0; i < c.length; i += 1) c[i] = (c[i] as number) * scale;
  // 限幅补增益：每轮按差值加增益再限幅（限幅会压低响度），至多 LIMITER_ROUNDS 轮、总量不超上限。
  let limiter = 0;
  let shortfall = wanted - linear;
  for (let round = 0; round < LIMITER_ROUNDS && shortfall > LIMITER_TOLERANCE_DB; round += 1) {
    const extra = Math.min(shortfall, options.max_limiter_gain_db - limiter);
    if (extra <= 0) break;
    limiter += extra;
    const boost = lin(extra);
    for (const c of channels) for (let i = 0; i < c.length; i += 1) c[i] = (c[i] as number) * boost;
    // 样本峰值压到上限再低 0.5 dB，给样本间峰值留余量。
    limit(channels, lin(options.true_peak_ceiling_db - 0.5));
    shortfall = options.target_lufs - integratedLoudness({ sampleRate: CANONICAL_SAMPLE_RATE, channels });
  }
  if (limiter > 0) {
    const after = truePeak({ sampleRate: CANONICAL_SAMPLE_RATE, channels });
    if (after > options.true_peak_ceiling_db) {
      const back = lin(options.true_peak_ceiling_db - after);
      for (const c of channels) for (let i = 0; i < c.length; i += 1) c[i] = (c[i] as number) * back;
    }
  }
  const gain = linear + limiter;
  return {
    pcm: { sampleRate: CANONICAL_SAMPLE_RATE, channels },
    readings: {
      source_sample_rate: input.sampleRate,
      source_channels: input.channels.length,
      source_loudness_lufs: round1(loudness),
      source_true_peak_db: round1(peak),
      truncated_ms: ms(truncated),
      trimmed_head_ms: ms(cutHead),
      trimmed_tail_ms: ms(cutTail),
      gain_db: round1(gain),
      limiter_gain_db: round1(limiter),
    },
  };
}

/** 解码任意来源（WAV、MP3、OGG）再规整；报告记 `format` 与 `readings`。 */
export async function normalizeAudio(
  bytes: Uint8Array,
  options: ConformOptions,
): Promise<{ format: AudioFormat; pcm: Pcm; readings: ConformReadings }> {
  const decoded = await decodeAudio(bytes);
  return { format: decoded.format, ...conformAudio(decoded.pcm, options) };
}
