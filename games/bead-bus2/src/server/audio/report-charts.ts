// 音频报告里的图（ERP4 ADR-0042 §12「报告用图回答问题」）：电平尺、规整前后波形、循环接缝、声谱。每张图一句 `summary`，
// 数据都来自量法读数（`@erp4/sdk/audio`），数直接标在图上，不另出表。schema 约束见 `@erp4/sdk` 的 ReportBlockSchema。
import type { ReportBlock } from "@erp4/sdk";
import {
  type AudioReadings,
  type ConformOptions,
  type ConformReadings,
  envelope,
  frameCount,
  type Pcm,
  SPECTROGRAM_DB_MAX,
  SPECTROGRAM_DB_MIN,
  seamEnvelope,
  spectrogram,
  WAVEFORM_BINS,
} from "@erp4/sdk/audio";

type Block<K extends ReportBlock["kind"]> = Extract<ReportBlock, { kind: K }>;
export type ChartBlock = Block<"CHART">;
export type HeatmapBlock = Block<"HEATMAP">;

/** 电平尺横轴的默认范围（dB）：数据（含区间带与标注线）超出时扩到包住全部点，取整到 5 dB。 */
export const LEVEL_AXIS_DEFAULT = { min: -40, max: 0 } as const;
const AXIS_STEP = 5;

const round1 = (v: number) => Math.round(v * 10) / 10;
const signed = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v)}`;
const minus = (v: number) => String(v).replace("-", "−");
const ms = (pcm: Pcm) => (frameCount(pcm) * 1000) / pcm.sampleRate;

/** 电平尺的规格：规整目标与上限（`ConformOptions`），加容差（游戏令牌 `loudness_tolerance_lu`，与规整目标同文件）。 */
export interface LevelSpec extends Pick<ConformOptions, "target_lufs" | "true_peak_ceiling_db"> {
  readonly tolerance_lu: number;
}

const LEVEL_ROWS = [
  "积分响度（LUFS）原始",
  "积分响度（LUFS）规整后",
  "真峰值（dBTP）原始",
  "真峰值（dBTP）规整后",
] as const;

/**
 * 电平尺：横轴 dB，纵轴四个读数（积分响度、真峰值各分原始与规整后）；原始为弱化点、规整后为突出点；区间带是目标 ± 容差，
 * 标注线是目标响度与真峰值上限。回答「达标了吗、挪了多少」。
 */
export function levelRuler(spec: LevelSpec, conform: ConformReadings, final: AudioReadings): ChartBlock {
  const raw = { loudness: conform.source_loudness_lufs, peak: conform.source_true_peak_db };
  const band = { from: round1(spec.target_lufs - spec.tolerance_lu), to: round1(spec.target_lufs + spec.tolerance_lu) };
  const values = [
    raw.loudness,
    raw.peak,
    final.loudness_lufs,
    final.true_peak_db,
    band.from,
    band.to,
    spec.true_peak_ceiling_db,
  ];
  const min = Math.min(LEVEL_AXIS_DEFAULT.min, Math.floor(Math.min(...values) / AXIS_STEP) * AXIS_STEP);
  const max = Math.max(LEVEL_AXIS_DEFAULT.max, Math.ceil(Math.max(...values) / AXIS_STEP) * AXIS_STEP);
  const within = Math.abs(final.loudness_lufs - spec.target_lufs) <= spec.tolerance_lu;
  const off = round1(final.loudness_lufs - spec.target_lufs);
  const summary = `规整后 ${minus(final.loudness_lufs)} LUFS，${
    within ? `在目标 ±${spec.tolerance_lu} 内` : `偏离目标 ${signed(off)} LU`
  }；增益 ${signed(conform.gain_db)} dB，限幅 ${conform.limiter_gain_db} dB；真峰值 ${minus(final.true_peak_db)} dBTP（上限 ${minus(spec.true_peak_ceiling_db)}）`;
  return {
    kind: "CHART",
    title: "电平尺",
    summary,
    x: { title: "电平（dB）", scale: "NUMBER", min, max },
    y: { title: "读数", scale: "CATEGORY", categories: [...LEVEL_ROWS] },
    series: [
      {
        name: "原始",
        mark: "POINT",
        emphasis: "MUTED",
        points: [
          { x: raw.loudness, y: LEVEL_ROWS[0] },
          { x: raw.peak, y: LEVEL_ROWS[2] },
        ],
      },
      {
        name: "规整后",
        mark: "POINT",
        emphasis: "HIGHLIGHT",
        points: [
          { x: final.loudness_lufs, y: LEVEL_ROWS[1] },
          { x: final.true_peak_db, y: LEVEL_ROWS[3] },
        ],
      },
    ],
    bands: [{ axis: "X", ...band, name: `目标 ${minus(spec.target_lufs)} ± ${spec.tolerance_lu} LU` }],
    rules: [
      { axis: "X", at: spec.target_lufs, name: `目标响度 ${minus(spec.target_lufs)} LUFS` },
      { axis: "X", at: spec.true_peak_ceiling_db, name: `真峰值上限 ${minus(spec.true_peak_ceiling_db)} dBTP` },
    ],
  };
}

/**
 * 规整前后的波形：横轴是原文件时间（ms），纵轴峰值 0–1；规整后的波形按裁掉的首部平移对齐；裁掉的首尾是区间带。
 * 规整前的波形由本函数用同一个量法（包络）从解码结果算出，只进报告，不成为属性。回答「改了哪里」。
 */
export function conformWaveform(before: Pcm, after: Pcm, conform: ConformReadings): ChartBlock {
  const total = round1(ms(before));
  const length = ms(after);
  const head = conform.trimmed_head_ms;
  const end = round1(Math.min(total, head + length));
  const at = (pcm: Pcm, offset: number) =>
    envelope(pcm, WAVEFORM_BINS).map((peak, b) => ({
      x: round1(offset + ((b + 0.5) * ms(pcm)) / WAVEFORM_BINS),
      y: peak,
    }));
  const cut = round1(total - end);
  const afterPoints = at(after, head);
  const lastX = afterPoints.at(-1)?.x ?? 0;
  const bands: ChartBlock["bands"] = [
    ...(head > 0 ? [{ axis: "X" as const, from: 0, to: Math.min(head, total), name: `裁掉的首部 ${head} ms` }] : []),
    ...(cut > 0
      ? [
          {
            axis: "X" as const,
            from: end,
            to: total,
            name: `裁掉的尾部 ${cut} ms（含截断 ${conform.truncated_ms} ms）`,
          },
        ]
      : []),
  ];
  return {
    kind: "CHART",
    title: "规整前后的波形",
    summary: `时长 ${Math.round(total)} → ${Math.round(length)} ms：裁掉首部 ${head} ms、尾部 ${Math.max(0, Math.round(cut))} ms`,
    x: { title: "原文件时间（ms）", scale: "NUMBER", min: 0, max: Math.ceil(Math.max(total, lastX)) },
    y: { title: "峰值", scale: "NUMBER", min: 0, max: 1 },
    series: [
      { name: "规整前", mark: "LINE", emphasis: "MUTED", points: at(before, 0) },
      { name: "规整后", mark: "LINE", emphasis: "HIGHLIGHT", points: afterPoints },
    ],
    ...(bands.length === 0 ? {} : { bands }),
  };
}

/**
 * 循环接缝：横轴以接缝为 0，前后各取 min(500 ms, 时长一半)，每侧 100 点包络，一条连续的线，接缝处一条标注线；
 * 断崖或尖刺即咔哒声。回答「接得顺不顺」。
 */
export function seamChart(pcm: Pcm, readings: Pick<AudioReadings, "seam_level_db" | "seam_jump">): ChartBlock {
  const { window_ms, points } = seamEnvelope(pcm);
  return {
    kind: "CHART",
    title: "循环接缝",
    summary: `接缝两侧各 ${Math.round(window_ms)} ms：电平差 ${readings.seam_level_db} dB，样本跳变 ${readings.seam_jump}（越小越顺）`,
    x: { title: "离接缝的时间（ms）", scale: "NUMBER", min: -Math.ceil(window_ms), max: Math.ceil(window_ms) },
    y: { title: "峰值", scale: "NUMBER", min: 0, max: 1 },
    series: [{ name: "接缝两侧的包络", mark: "LINE", points: points.map((p) => ({ x: p.ms, y: p.peak })) }],
    rules: [{ axis: "X", at: 0, name: "接缝" }],
  };
}

/** 低于这个强度（dB）的频带算没有能量，用来找「高于多少 Hz 基本没有声音」。 */
const SPECTRUM_FLOOR_DB = -60;

/** 声谱：STFT 功率谱按对数频率画成热力图（`view: SPECTROGRAM`，工作台放进「声谱」页签）。回答「频谱长什么样」。 */
export function spectrogramBlock(pcm: Pcm): HeatmapBlock {
  const s = spectrogram(pcm);
  const bandMean = s.db.map((row) => row.reduce((a, b) => a + b, 0) / row.length);
  const strongest = bandMean.indexOf(Math.max(...bandMean));
  const audible = s.db.map((row) => Math.max(...row) >= SPECTRUM_FLOOR_DB);
  const top = audible.lastIndexOf(true);
  const tail = top < 0 ? "全程低于 −60 dB" : `高于 ${s.frequencies_hz[top]} Hz 基本没有能量`;
  return {
    kind: "HEATMAP",
    title: "声谱",
    summary: `最强的频带约 ${s.frequencies_hz[strongest]} Hz；${tail}`,
    view: "SPECTROGRAM",
    x: { title: "时间（ms）", bins: [...s.times_ms] },
    y: { title: "频率（Hz）", bins: [...s.frequencies_hz] },
    z: s.db.map((row) => [...row]),
    z_range: { min: SPECTROGRAM_DB_MIN, max: SPECTROGRAM_DB_MAX, unit: "dB" },
  };
}
