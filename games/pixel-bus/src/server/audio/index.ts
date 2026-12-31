// 音频产品与它的 Job（ERP4 ADR-0042 §1、§3、§4、§7、§8、§12，M11 阶段 3c）：一个产品 `audio`，按 `type`（音效 SFX、音乐 MUSIC、
// 语音 VOICE，即引擎的音频总线）分，原声与剪辑共用产品，通过来源关联。三个 Job：`audio_generate`（模型生成，编排子 `audio.generate`，
// 原样保存模型返回的原声、写 `model`）、`audio_synthesize`（本地合成音效，免费）、`audio_conform`（任一音频规整成新的规范件，可截取、可循环）。
// 规整的目标与上限是游戏令牌（`data/audio-conform.json`，每种 `type` 一份）；工序身份与参数、原格式、增益与读数都写进报告
// （ADR-0023 §2：先结论，再按链路一步一节）。导入的与模型返回的原件原样存，规范件由规整产出。

import {
  type AttributeDeclaration,
  choice,
  defineComputeTask,
  defineJob,
  defineProduct,
  type Evidence,
  type InputItem,
  itemRef,
  type ProductionOutput,
  REPORT_MEDIA_TYPE,
  type ReportBlock,
  z,
} from "@erp4/sdk";
import {
  AUDIO_LOOP_PROCESS,
  AUDIO_NORMALIZE_PROCESS,
  AUDIO_SELECTION_PROCESS,
  AUDIO_SYNTH_PROCESS,
  AUDIO_TRIM_PROCESS,
  AudioError,
  type AudioReadings,
  CANONICAL_SAMPLE_RATE,
  type ConformOptions,
  type ConformReadings,
  conformAudio,
  decodeAudio,
  encodeWav,
  loopCrossfade,
  measureAudio,
  type Pcm,
  resample,
  seam,
  selectAudio,
  sniffAudio,
  synthesize,
  trimPhrase,
} from "@erp4/sdk/audio";
import { JOB_NAMESPACE } from "../../shared/game.ts";
import { type ConclusionRow, conclusionTable, step } from "../art/report-parts.ts";
import {
  contentUsage,
  inheritedProductionUsageParam,
  productionUsageParam,
  stockUsageAttribute,
} from "../content-usage.ts";
import { audioDelivery } from "../export/asset-delivery.ts";
import { SLOT_NAME } from "../skin/content.ts";
import { workContext } from "../work.ts";
import { AUDIO_CATEGORIES } from "./categories.ts";
import {
  AUDIO_CONTENT_MEDIA_TYPES,
  AUDIO_MAX_BYTES,
  measureAudioAttributes,
  SOUND_MEDIA_TYPE,
  validateAudioContent,
} from "./content.ts";
import { conformWaveform, levelRuler, seamChart, spectrogramBlock } from "./report-charts.ts";
import { AUDIO_SLOT_SPEC, targetAudioSpec } from "./slot-spec.ts";
import {
  AUDIO_TARGET_OF,
  AUDIO_TOKENS,
  type AudioType,
  conformOptions,
  presetRecipe,
  SFX_PRESETS,
  type SfxPreset,
} from "./tokens.ts";

export * from "./categories.ts";
export * from "./content.ts";
export * from "./report-charts.ts";
export * from "./tokens.ts";

/** 名称的长度上限。 */
const NAME_MAX = 60;
/** 描述（一两句话写听起来是什么）、来路、调性、语音各项的长度上限；BPM 的范围。 */
const DESCRIPTION_MAX = 600;
const ORIGIN_MAX = 200;
const KEY_MAX = 20;
const VOICE_FIELD_MAX = 80;
const TRANSCRIPT_MAX = 2000;
const BPM_RANGE = { min: 20, max: 400 } as const;
/** 一次规整最多取几件来源（现在一件）；生成最多带几张图片参考。 */
const DERIVED_MAX = 4;
const IMAGE_REFERENCES_MAX = 10;

/** 平台的音频生成 Job 类型与它给游戏的结果（`{ evidence_id, model, text? }`）。 */
const AUDIO_GENERATE = "audio.generate";
const GenerateResult = z.object({ evidence_id: z.string(), model: z.string(), text: z.string().optional() });

export const AUDIO_TYPES = ["SFX", "MUSIC", "VOICE"] as const;
const TYPE_TITLES = { SFX: "音效", MUSIC: "音乐", VOICE: "语音" } as const;

// ---- 产品 --------------------------------------------------------------------------------------------------------

const given = (a: Omit<AttributeDeclaration, "required" | "source">, required = false): AttributeDeclaration => ({
  ...a,
  required,
  source: "GIVEN",
});

const measured = (a: Omit<AttributeDeclaration, "required" | "source">, required: boolean): AttributeDeclaration => ({
  ...a,
  required,
  source: "MEASURED",
});

/** 听感读数：只有规范件才有，全静音时也没有，所以都可选。 */
const listening = (a: Omit<AttributeDeclaration, "required" | "source">) => measured(a, false);

export const audio = defineProduct({
  id: "audio",
  title: "音频",
  description:
    "游戏里的音频，按类型分音效、音乐、语音（引擎的音频总线）：导入的与模型返回的原件原样存，规整后得到 48 kHz 16 位 PCM 的规范 WAV；可从同一原声反复选段",
  attributes: [
    stockUsageAttribute,
    given(
      {
        name: "name",
        title: "名称",
        type: "STRING",
        constraints: { min_length: 1, max_length: NAME_MAX },
        key: true,
        description: "短名，如「豆子落盒啵」；来路写在「来路」里",
      },
      true,
    ),
    given(
      {
        name: "description",
        title: "描述",
        type: "STRING",
        constraints: { min_length: 1, max_length: DESCRIPTION_MAX },
        description: "一两句话写这段声音听起来是什么；槽的要求在游戏槽表里，不写在这",
      },
      true,
    ),
    given(
      {
        name: "type",
        title: "类型",
        type: "ENUM",
        enum_values: AUDIO_TYPES.map((value) => ({ value, title: TYPE_TITLES[value] })),
        key: true,
        description: "音效、音乐、语音：引擎的音频总线，决定规整参数、默认模型与分包",
      },
      true,
    ),
    given({
      name: "target_slot",
      title: "目标槽",
      type: "STRING",
      constraints: { min_length: 1, max_length: 80 },
      key: true,
      description: "声音的稳定用途键；正式册位按此键精确匹配，制作时读取同一用途的混音目标",
    }),
    given({
      name: "category",
      title: "分类",
      type: "ENUM",
      enum_values: AUDIO_CATEGORIES.map((c) => ({ value: c.key, title: `${c.title}（${c.ucs}）` })),
      key: true,
      description: "照 UCS 的 Category 分类，取值只列本游戏槽表与 gaa 来源覆盖的类",
    }),
    given({
      name: "origin",
      title: "来源及授权",
      type: "STRING",
      constraints: { max_length: ORIGIN_MAX },
      description: "写明作者、素材库或自制方式，以及使用授权或许可依据。",
    }),
    given({
      name: "loopable",
      title: "可循环",
      type: "BOOLEAN",
      key: true,
      description: "可首尾相接的整段循环。正式交付必填，单发请选择否",
    }),
    given({
      name: "bpm",
      title: "速度（BPM）",
      type: "INTEGER",
      constraints: BPM_RANGE,
      description: "来自提示词或来源清单，给不出就空；暂不自动检测",
    }),
    given({
      name: "musical_key",
      title: "调性",
      type: "STRING",
      constraints: { max_length: KEY_MAX },
      description: "如 C 大调；来自提示词或来源清单，给不出就空",
    }),
    given({ name: "speaker", title: "说话人", type: "STRING", constraints: { max_length: VOICE_FIELD_MAX } }),
    given({ name: "voice", title: "音色", type: "STRING", constraints: { max_length: VOICE_FIELD_MAX } }),
    given({ name: "language", title: "语言", type: "STRING", constraints: { max_length: VOICE_FIELD_MAX } }),
    given({ name: "transcript", title: "文稿", type: "STRING", constraints: { max_length: TRANSCRIPT_MAX } }),
    {
      name: "model",
      title: "生成模型",
      type: "STRING",
      constraints: { max_length: VOICE_FIELD_MAX },
      required: false,
      source: "PRODUCED",
      description: "由模型生成的件记所用的模型；产件 Job 写入，只读",
    },
    measured(
      {
        name: "duration_ms",
        title: "时长",
        type: "INTEGER",
        constraints: { min: 1 },
        unit: "ms",
        key: true,
        description: "读文件头（MP3 按帧头扫描，OGG 按最后一页的位置），不解码",
      },
      true,
    ),
    measured({ name: "channels", title: "声道", type: "INTEGER", constraints: { min: 1, max: 8 } }, true),
    measured({ name: "sample_rate", title: "采样率", type: "INTEGER", constraints: { min: 1 }, unit: "Hz" }, true),
    measured(
      {
        name: "canonical",
        title: "规范格式",
        type: "BOOLEAN",
        description: "只看格式：48 kHz 16 位 PCM WAV；能不能交付另看响度与目标槽",
      },
      true,
    ),
    listening({
      name: "loudness_lufs",
      title: "积分响度",
      type: "DECIMAL",
      constraints: { min: -100, max: 20 },
      unit: "LUFS",
      key: true,
      description: "BS.1770：K 加权、400 ms 块、双门限；不足 400 ms 补静音再量；只有规范件才有",
    }),
    listening({
      name: "true_peak_db",
      title: "真峰值",
      type: "DECIMAL",
      constraints: { min: -100, max: 20 },
      unit: "dBTP",
      description: "4 倍过采样；只有规范件才有",
    }),
    listening({
      name: "head_silence_ms",
      title: "首静音",
      type: "INTEGER",
      constraints: { min: 0 },
      unit: "ms",
      description: "开头低于 -60 dBFS 的时长",
    }),
    listening({
      name: "tail_silence_ms",
      title: "尾静音",
      type: "INTEGER",
      constraints: { min: 0 },
      unit: "ms",
      description: "结尾低于 -60 dBFS 的时长",
    }),
    listening({
      name: "waveform",
      title: "波形",
      type: "LIST",
      item_type: "DECIMAL",
      constraints: { min_items: 96, max_items: 96, min: 0, max: 1 },
      description: "96 段峰值（0–1），工作台画缩略波形",
    }),
    listening({
      name: "seam_level_db",
      title: "接缝电平差",
      type: "DECIMAL",
      constraints: { min: 0, max: 96 },
      unit: "dB",
      description: "首尾各 20 ms 的均方根电平差；循环音乐才看",
    }),
    listening({
      name: "seam_jump",
      title: "接缝跳变",
      type: "DECIMAL",
      constraints: { min: 0, max: 2 },
      description: "首尾拼接处的样本跳变；循环音乐才看",
    }),
  ],
  title_attribute: "name",
  description_attribute: "description",
  summary_attributes: ["production_usage", "type", "duration_ms"],
  media: {
    content: AUDIO_CONTENT_MEDIA_TYPES,
    report: [REPORT_MEDIA_TYPE],
    max_bytes: AUDIO_MAX_BYTES,
    waveform: "waveform",
    loop: "loopable",
  },
  sources: [
    {
      role: "image_references",
      title: "图片参考",
      product: "reference_image",
      required: false,
      many: { min: 1, max: IMAGE_REFERENCES_MAX },
      reference: true,
    },
    {
      role: "derived_from",
      title: "衍生自音频",
      product: "audio",
      required: false,
      many: { min: 1, max: DERIVED_MAX },
    },
  ].map((source) => ({ ...source, production_only: true })),
  slot_attribute: "target_slot",
  slot_spec: AUDIO_SLOT_SPEC,
  delivery: audioDelivery,
  validate_content: validateAudioContent,
  measure_content: measureAudioAttributes,
  importable: true,
  appearance: { icon: "SOUND", color: "CYAN" },
});

// ---- 报告 --------------------------------------------------------------------------------------------------------

const report = (blocks: readonly ReportBlock[]) => ({
  bytes: new TextEncoder().encode(JSON.stringify({ blocks })),
  media_type: REPORT_MEDIA_TYPE,
});

const processText = (p: { readonly id: string; readonly version: number }) => `${p.id} v${p.version}`;

const table = (title: string, rows: readonly (readonly [string, string | number])[]): ReportBlock => ({
  kind: "TABLE",
  title,
  columns: [
    { key: "field", label: "项" },
    { key: "value", label: "值" },
  ],
  rows: rows.map(([field, value]) => ({ field, value: String(value) })),
});

const verdictOf = (ok: boolean) => (ok ? "通过" : "不通过");

/** 结论：规整的目标与上限对照成品读数（响度只记录，其余是上限与声道的核对）。 */
function conclusionRows(options: ConformOptions, r: AudioReadings, loop: boolean): ConclusionRow[] {
  return [
    {
      item: "积分响度",
      requirement: `目标 ${options.target_lufs} LUFS`,
      measured: `${r.loudness_lufs} LUFS`,
      verdict: "—",
    },
    {
      item: "真峰值",
      requirement: `≤ ${options.true_peak_ceiling_db} dBTP`,
      measured: `${r.true_peak_db} dBTP`,
      verdict: verdictOf(r.true_peak_db <= options.true_peak_ceiling_db),
    },
    {
      item: "声道",
      requirement: String(options.channels),
      measured: String(r.channels),
      verdict: verdictOf(r.channels === options.channels),
    },
    {
      item: "时长",
      requirement: `≤ ${options.max_duration_ms} ms`,
      measured: `${r.duration_ms} ms`,
      verdict: verdictOf(r.duration_ms <= options.max_duration_ms),
    },
    {
      item: "首尾静音",
      requirement: `首 ≤ ${options.max_head_silence_ms} ms，尾 ≤ ${options.max_tail_silence_ms} ms`,
      measured: `首 ${r.head_silence_ms} ms，尾 ${r.tail_silence_ms} ms`,
      verdict: verdictOf(
        r.head_silence_ms <= options.max_head_silence_ms && r.tail_silence_ms <= options.max_tail_silence_ms,
      ),
    },
    ...(loop
      ? [
          {
            item: "循环接缝",
            requirement: "只记录",
            measured: `电平差 ${r.seam_level_db} dB，跳变 ${r.seam_jump}`,
            verdict: "—",
          },
        ]
      : []),
  ];
}

/** 规整一步：工序身份与参数、原格式与增益、限幅量。 */
function conformStep(
  options: ConformOptions,
  conform: ConformReadings,
  format: string,
  waveform: ReportBlock,
): ReportBlock {
  return step(
    "规整",
    `${format} → 48 kHz 16 位 WAV，增益 ${conform.gain_db} dB（限幅补 ${conform.limiter_gain_db} dB）`,
    [
      waveform,
      table("工序", [
        ["工序", processText(AUDIO_NORMALIZE_PROCESS)],
        ["声道", options.channels],
        ["目标响度（LUFS）", options.target_lufs],
        ["真峰值上限（dBTP）", options.true_peak_ceiling_db],
        ["限幅补增益上限（dB）", options.max_limiter_gain_db],
        ["首静音保留上限（ms）", options.max_head_silence_ms],
        ["尾静音保留上限（ms）", options.max_tail_silence_ms],
        ["最长时长（ms）", options.max_duration_ms],
      ]),
      table("读数", [
        ["原格式", format],
        ["原采样率（Hz）", conform.source_sample_rate],
        ["原声道", conform.source_channels],
        ["总增益（dB，限幅前）", conform.gain_db],
        ["限幅补的增益（dB）", conform.limiter_gain_db],
        ["截断（ms）", conform.truncated_ms],
        ["裁掉的首静音（ms）", conform.trimmed_head_ms],
        ["裁掉的尾静音（ms）", conform.trimmed_tail_ms],
      ]),
    ],
  );
}

/** 电平尺的规格：规整目标与上限，加容差令牌。 */
const levelSpec = (options: ConformOptions) => ({
  target_lufs: options.target_lufs,
  true_peak_ceiling_db: options.true_peak_ceiling_db,
  tolerance_lu: AUDIO_TOKENS.loudness_tolerance_lu,
});

/** 声谱一步（收起）：块自带 `summary`，也是件详情「声谱」页签读的那一块。 */
function spectrogramStep(pcm: Pcm): ReportBlock {
  const block = spectrogramBlock(pcm);
  return step("声谱", block.summary, [block]);
}

/** 工序的失败转成声明的错误码：全静音是平台的 `AUDIO_SILENT`，其余音频与范围问题是本游戏的码。 */
async function failing<T>(ctx: { fail(code: string, detail?: string): never }, work: () => Promise<T> | T): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof AudioError)
      return ctx.fail(
        error.code === "AUDIO_SILENT" ? "AUDIO_SILENT" : "PIXEL_BUS_AUDIO_UNUSABLE",
        `${error.code}：${error.message}`,
      );
    if (error instanceof RangeError) return ctx.fail("PIXEL_BUS_AUDIO_RANGE", error.message);
    throw error;
  }
}

const slotParam = z.string().regex(SLOT_NAME).meta({
  title: "声音用途",
  description: "可填写已登记的用途键，如 sfx.board，按该用途的目标响度和时长规整；留空可先制作通用候选。",
});

/** 件的身份参数（ADR-0042 §4）：名称、描述、分类；各来路的默认不同，所以都可选，必填与否由各 Job 判。 */
const nameParam = z.string().min(1).max(NAME_MAX).meta({ title: "名称", description: "短名，如「小人上车」" });
const descriptionParam = z
  .string()
  .min(1)
  .max(DESCRIPTION_MAX)
  .meta({ title: "描述", description: "用一两句话描述听到的动作、音色和情绪，方便选型时辨认。" });
const categoryParam = choice(Object.fromEntries(AUDIO_CATEGORIES.map((c) => [c.key, `${c.title}（${c.ucs}）`]))).meta({
  title: "分类",
  description: "按声音内容分类，便于在素材库筛选。",
});

// ---- 音效：本地合成 ----------------------------------------------------------------------------------------------

const n = (min: number, max: number, title: string) => z.number().min(min).max(max).optional().meta({ title });

/** 一层的参数（取值范围同 `SynthLayer`；没填的取合成器的默认值，`synthesize` 再校验一遍）。 */
const LayerParam = z.strictObject({
  source: choice({
    sine: "正弦",
    triangle: "三角",
    square: "方波",
    saw: "锯齿",
    noise: "噪声",
    pulse: "点火脉冲串",
    fm: "调频",
    partials: "加法泛音",
  }).meta({ title: "声源" }),
  start_seconds: n(0, 10, "起点（秒）"),
  duration_seconds: z.number().gt(0).max(10).optional().meta({ title: "时长（秒）" }),
  frequency_hz: n(10, 16_000, "起始频率（Hz）"),
  frequency_end_hz: n(10, 16_000, "结束频率（Hz）"),
  pitch_curve: choice({ linear: "线性", exponential: "指数" }).optional().meta({ title: "音高曲线" }),
  vibrato_hz: n(0, 60, "颤音频率（Hz）"),
  vibrato_cents: n(0, 1200, "颤音幅度（音分）"),
  pulse_width: n(0.01, 0.5, "脉冲宽度"),
  fm_ratio: z.number().gt(0).max(16).optional().meta({ title: "调频比" }),
  fm_index: n(0, 20, "调频指数"),
  partials: z
    .array(z.tuple([z.number().gt(0).max(32), z.number().min(-1).max(1)]))
    .max(16)
    .optional()
    .meta({ title: "加法泛音", description: "[频率比, 振幅]；只给泛音声源用" }),
  attack_seconds: n(0, 5, "起音（秒）"),
  hold_seconds: n(0, 10, "保持（秒）"),
  decay_seconds: n(0, 10, "衰减（秒）"),
  tremolo_hz: n(0, 60, "震音频率（Hz）"),
  tremolo_depth: n(0, 1, "震音深度"),
  filter: choice({ lowpass: "低通", highpass: "高通", bandpass: "带通" }).optional().meta({ title: "滤波" }),
  cutoff_hz: n(20, 20_000, "截止频率（Hz）"),
  cutoff_end_hz: n(20, 20_000, "结束截止频率（Hz）"),
  resonance_q: n(0.1, 30, "共振 Q"),
  drive: n(0, 1, "饱和"),
  gain_db: n(-60, 12, "增益（dB）"),
  pan: n(-1, 1, "声像"),
});

const RecipeParam = z.strictObject({
  duration_seconds: z.number().min(0.05).max(10).meta({ title: "总时长（秒）" }),
  layers: z.array(LayerParam).min(1).max(16).meta({ title: "各层" }),
  room: n(0, 1, "房间混响"),
  seed: z.int().min(0).max(0xffffffff).optional().meta({ title: "随机种子" }),
});

export const AudioSynthesizeParams = z
  .strictObject({
    production_usage: productionUsageParam,
    target_slot: slotParam.optional(),
    name: nameParam.optional().meta({ description: "合成预设时默认取预设的标题；配方必填" }),
    description: descriptionParam.optional().meta({ description: "合成预设时默认取预设的描述；配方必填" }),
    category: categoryParam.optional().meta({ description: "合成预设时默认取预设的分类；配方必填" }),
    preset: choice(Object.fromEntries(SFX_PRESETS.map((p) => [p.name, p.title])))
      .optional()
      .meta({ title: "合成预设", description: "选择已有音色预设，与「分层配方」二选一。" }),
    recipe: RecipeParam.optional().meta({
      title: "分层配方",
      description: "自行设计声源与包络，与「合成预设」二选一；使用配方时须填写名称、描述与分类。",
    }),
    duration_seconds: z
      .number()
      .min(0.05)
      .max(10)
      .optional()
      .meta({ title: "时长（秒）", description: "覆盖合成预设的默认时长。使用分层配方时，在配方内填写。" }),
    seed: z
      .int()
      .min(0)
      .max(0xffffffff)
      .optional()
      .meta({ title: "随机种子", description: "只用于合成预设；同种子同声音。", "x-parameter-role": "TUNING" }),
  })
  .superRefine((p, issue) => {
    if ((p.preset === undefined) === (p.recipe === undefined))
      issue.addIssue({ code: "custom", path: ["preset"], message: "合成预设与配方必须二选一" });
    for (const field of ["name", "description", "category"] as const)
      if (p.recipe !== undefined && p[field] === undefined)
        issue.addIssue({ code: "custom", path: [field], message: "使用分层配方时须填写名称、描述与分类" });
    if (p.recipe !== undefined && (p.duration_seconds !== undefined || p.seed !== undefined))
      issue.addIssue({ code: "custom", path: ["recipe"], message: "时长与种子只用于合成预设；配方里自带" });
  });
type AudioSynthesizeParams = z.output<typeof AudioSynthesizeParams>;

/** 合成件的身份：参数优先，预设补默认；配方三项必填（参数校验已保证，缺了是校验被绕过）。 */
function synthesizedIdentity(params: AudioSynthesizeParams, preset: SfxPreset | undefined) {
  const name = params.name ?? preset?.title;
  const description = params.description ?? preset?.description;
  const category = params.category ?? preset?.category;
  if (name === undefined || description === undefined || category === undefined)
    throw new Error("a recipe reached execution without name, description or category");
  return { name, description, category };
}

export const audioSynthesizeTask = defineComputeTask<AudioSynthesizeParams, ProductionOutput>({
  id: JOB_NAMESPACE + ".audio_synthesize",
  file: import.meta.url,
  export: "synthesizeWork",
});
/** 纯合成、规整及报告工序在线程内执行，业务错误沿用 GameFailure。 */
export async function synthesizeWork(params: AudioSynthesizeParams): Promise<ProductionOutput> {
  const ctx = workContext;

  const preset = params.preset === undefined ? undefined : SFX_PRESETS.find((p) => p.name === params.preset);
  if (params.preset !== undefined && preset === undefined) throw new Error(`unknown preset ${params.preset}`);
  const recipe =
    preset === undefined
      ? (params.recipe as NonNullable<typeof params.recipe>)
      : presetRecipe(preset, { duration_seconds: params.duration_seconds, seed: params.seed });
  const options = await failing(ctx, () => targetConformOptions("SFX", params.target_slot));
  const { source, pcm, readings } = await failing(ctx, () => {
    const source = synthesize(recipe as Parameters<typeof synthesize>[0]);
    return { source, ...conformAudio(source, options) };
  });
  const bytes = encodeWav(pcm);
  const measuredReadings = measureAudio(bytes);
  const layers = (recipe.layers as readonly unknown[]).length;
  return {
    items: [
      {
        attributes: {
          ...synthesizedIdentity(params, preset),
          production_usage: params.production_usage,
          type: "SFX",
          loopable: false,
          ...(params.target_slot === undefined ? {} : { target_slot: params.target_slot }),
        },
        content: { bytes, media_type: SOUND_MEDIA_TYPE },
        report: report([
          conclusionTable(conclusionRows(options, measuredReadings, false)),
          levelRuler(levelSpec(options), readings, measuredReadings),
          step("合成", preset === undefined ? `配方，${layers} 层` : `预设「${preset.title}」（${preset.name}）`, [
            table("工序", [
              ["工序", processText(AUDIO_SYNTH_PROCESS)],
              ["来源", preset === undefined ? "配方" : `预设 ${preset.name}`],
              ["总时长（秒）", recipe.duration_seconds],
              ["层数", layers],
              ["随机种子", recipe.seed ?? 0],
            ]),
          ]),
          conformStep(options, readings, "合成（48 kHz 双声道）", conformWaveform(source, pcm, readings)),
          spectrogramStep(pcm),
        ]),
      },
    ],
  };
}

export const audioSynthesize = defineJob({
  type: `${JOB_NAMESPACE}.audio_synthesize`,
  title: "本地合成音效",
  description: "选择合成预设或填写分层配方，免费制作一段音效。输出会按声音用途规整响度、声道与时长。",
  kind: "PRODUCTION",
  product: "audio",
  max_items: 1,
  execution: "LEAF",
  errors: ["PIXEL_BUS_USAGE_NOT_ALLOWED", "PIXEL_BUS_AUDIO_UNUSABLE", "PIXEL_BUS_AUDIO_RANGE", "AUDIO_SILENT"],
  params: AudioSynthesizeParams,
  examples: [{ title: "乘客落座", params: { target_slot: "sfx.board", preset: "board" } }],
  queue: "jobs.compute",
  async execute(ctx, params: AudioSynthesizeParams) {
    return await ctx.compute(audioSynthesizeTask, params);
  },
});

// ---- 规整工序 ----------------------------------------------------------------------------------------

const TrimParam = z
  .strictObject({
    start_ms: z.int().min(0).max(3_600_000).meta({ title: "起点（毫秒）" }),
    length_ms: z
      .int()
      .min(50)
      .max(3_600_000)
      .meta({ title: "目标长度（毫秒）", description: "截断点落在 0.7–1.0 倍之间能量最低处" }),
    fade_ms: z.int().min(0).max(5000).default(AUDIO_TOKENS.trim.fade_ms).meta({ title: "尾部淡出（毫秒）" }),
  })
  .optional()
  .meta({ title: "按乐句截取", description: "不填就取整段" });

const LoopParam = z
  .strictObject({
    crossfade_ms: z
      .int()
      .min(1)
      .max(30_000)
      .default(AUDIO_TOKENS.loop.crossfade_ms)
      .meta({ title: "交叉淡化（毫秒）" }),
  })
  .optional()
  .meta({ title: "循环交叉淡化", description: "填了就把尾部与开头等功率交叉淡化，首尾可接；成品「可循环」" });

const typeParam = choice({ SFX: "音效", MUSIC: "音乐", VOICE: "语音" }).meta({
  title: "类型",
  description: "选择音效、音乐或语音，采用对应的默认模型与音频规格。",
});
const bpmParam = z
  .int()
  .min(BPM_RANGE.min)
  .max(BPM_RANGE.max)
  .optional()
  .meta({ title: "速度（BPM）", description: "来自提示词或来源清单；不知道就不填" });
const keyParam = z
  .string()
  .min(1)
  .max(KEY_MAX)
  .optional()
  .meta({ title: "调性", description: "如 C 大调；不知道就不填" });

/** 正式位置的制作参数与交付合同来自同一份声明。 */
function targetConformOptions(type: AudioType, slot: string | undefined): ConformOptions {
  const options = conformOptions(type);
  const spec = targetAudioSpec(type, slot);
  return spec
    ? {
        ...options,
        target_lufs: spec.mix_lufs ?? options.target_lufs,
        channels: spec.channels ?? options.channels,
      }
    : options;
}

const SelectionParam = z
  .strictObject({
    start_ms: z.int().min(0).meta({ title: "起点 A（毫秒）" }),
    end_ms: z.int().positive().meta({ title: "终点 B（毫秒）" }),
    fade_in_ms: z.int().min(0).default(0).meta({ title: "淡入（毫秒）" }),
    fade_out_ms: z.int().min(0).default(0).meta({ title: "淡出（毫秒）" }),
    loopable: z
      .boolean()
      .default(false)
      .meta({ title: "标记为循环候选", description: "保持选区长度，交付时另验接缝。" }),
  })
  .meta({ title: "精确截取", description: "保留原声时间轴上的完整选区，不能与按乐句截取或交叉淡化同时使用。" })
  .optional();

interface ConformInput {
  readonly selection: z.output<typeof SelectionParam>;
  readonly target_slot: string | undefined;
  readonly type: AudioType;
  /** 要规整的音频原件（WAV、MP3 或 OGG）。 */
  readonly bytes: Uint8Array;
  readonly trim: { start_ms: number; length_ms: number; fade_ms: number } | undefined;
  readonly loop: { crossfade_ms: number } | undefined;
  /** 报告里「来源」一步：参考音频的件，或生成的请求与结果。 */
  readonly origin: ReportBlock;
}

/** 解码 → 截取（可选）→ 规整 → 循环（可选）→ 写规范 WAV；报告记各步的工序身份、参数与读数。 */
async function conformReference(input: ConformInput) {
  const options = targetConformOptions(input.type, input.target_slot);
  const spec = targetAudioSpec(input.type, input.target_slot);
  const selection = input.selection;
  if (selection) {
    const length = selection.end_ms - selection.start_ms;
    const limit = spec?.max_duration_ms ?? options.max_duration_ms;
    if (length > limit || length > options.max_duration_ms) throw new RangeError("选区超出目标用途允许的时长");
  }
  const decoded = await decodeAudio(input.bytes);
  const wholeTake = spec !== undefined && spec.max_duration_ms === undefined && !selection && !input.trim;
  if (wholeTake && (decoded.pcm.channels[0]?.length ?? 0) * 1000 > options.max_duration_ms * decoded.pcm.sampleRate)
    throw new RangeError("原件超过单段规整上限，请明确选择需要的区间");
  const steps: ReportBlock[] = [];
  let pcm: Pcm = decoded.pcm;
  if (selection) {
    pcm = selectAudio(resample(pcm, CANONICAL_SAMPLE_RATE), selection);
    steps.push(
      step("精确截取", `从 ${selection.start_ms} ms 取到 ${selection.end_ms} ms，保留区间内静音`, [
        table("工序", [
          ["工序", processText(AUDIO_SELECTION_PROCESS)],
          ["起点（ms）", selection.start_ms],
          ["终点（ms）", selection.end_ms],
          ["淡入（ms）", selection.fade_in_ms],
          ["淡出（ms）", selection.fade_out_ms],
        ]),
      ]),
    );
  } else if (input.trim !== undefined) {
    const trim = input.trim;
    const trimmed = trimPhrase(pcm, trim);
    pcm = trimmed.pcm;
    steps.push(
      step("截取", `从 ${trimmed.readings.start_ms} ms 取到 ${trimmed.readings.cut_ms} ms`, [
        table("工序", [
          ["工序", processText(AUDIO_TRIM_PROCESS)],
          ["起点（ms）", trim.start_ms],
          ["目标长度（ms）", trim.length_ms],
          ["尾部淡出（ms）", trim.fade_ms],
        ]),
        table("读数", [
          ["起点（ms）", trimmed.readings.start_ms],
          ["截断点（ms）", trimmed.readings.cut_ms],
          ["淡出（ms）", trimmed.readings.fade_ms],
        ]),
      ]),
    );
  }
  const before = pcm;
  const conformed = conformAudio(
    before,
    selection || wholeTake
      ? {
          ...options,
          max_head_silence_ms: options.max_duration_ms,
          max_tail_silence_ms: options.max_duration_ms,
        }
      : options,
  );
  const conformedPcm = conformed.pcm;
  pcm = conformedPcm;
  if (input.loop !== undefined) {
    const loop = input.loop;
    const looped = loopCrossfade(pcm, loop.crossfade_ms);
    // 交叉淡化会叠加幅值，按原目标再次定响，并保留接缝两端和整段帧数。
    const finalConform = conformAudio(looped.pcm, {
      ...options,
      max_head_silence_ms: options.max_duration_ms,
      max_tail_silence_ms: options.max_duration_ms,
    });
    pcm = finalConform.pcm;
    const finalSeam = seam(pcm);
    steps.push(
      step(
        "循环",
        `交叉淡化 ${looped.readings.crossfade_ms} ms，接缝跳变 ${looped.readings.seam_jump_before} → ${finalSeam.jump}`,
        [
          seamChart(pcm, {
            seam_level_db: finalSeam.level_db,
            seam_jump: finalSeam.jump,
          }),
          table("工序", [
            ["工序", processText(AUDIO_LOOP_PROCESS)],
            ["交叉淡化（ms）", loop.crossfade_ms],
          ]),
          table("循环后定响", [
            ["目标响度（LUFS）", options.target_lufs],
            ["增益（dB）", finalConform.readings.gain_db],
            ["限幅增益（dB）", finalConform.readings.limiter_gain_db],
          ]),
          table("接缝读数", [
            ["电平差前（dB）", looped.readings.seam_level_db_before],
            ["电平差后（dB）", finalSeam.level_db],
            ["跳变前", looped.readings.seam_jump_before],
            ["跳变后", finalSeam.jump],
          ]),
        ],
      ),
    );
  }
  const bytes = encodeWav(pcm);
  const final = measureAudio(bytes);
  // 规整一步排在截取之后、循环之前：照工序顺序（截取 → 规整 → 循环）。
  const conformAt = steps.findIndex((b) => b.kind === "SECTION" && b.title === "循环");
  const conformBlock = conformStep(
    options,
    conformed.readings,
    decoded.format,
    conformWaveform(before, conformedPcm, conformed.readings),
  );
  steps.splice(conformAt < 0 ? steps.length : conformAt, 0, conformBlock);
  return {
    bytes,
    blocks: [
      conclusionTable(conclusionRows(options, final, selection?.loopable ?? input.loop !== undefined)),
      levelRuler(levelSpec(options), conformed.readings, final),
      input.origin,
      ...steps,
      spectrogramStep(pcm),
    ],
  };
}

// ---- 规整音频 ----------------------------------------------------------------------------------------------------

export const AudioConformParams = z
  .strictObject({
    production_usage: inheritedProductionUsageParam,
    derived_from: z
      .array(itemRef("audio"))
      .min(1)
      .max(1)
      .meta({ title: "来源音频", description: "要规整的那一件音频（导入的、模型生成的或已规整的）" }),
    type: typeParam.optional().meta({ description: "不填就继承来源音频的类型" }),
    target_slot: slotParam.optional(),
    name: nameParam.optional().meta({ description: "不填就继承来源音频的名称" }),
    description: descriptionParam.optional().meta({ description: "不填就继承来源音频的描述" }),
    category: categoryParam.optional().meta({ description: "不填就继承来源音频的分类（它有的话）" }),
    bpm: bpmParam,
    musical_key: keyParam,
    selection: SelectionParam,
    trim: TrimParam,
    loop: LoopParam,
  })
  .superRefine(({ selection, trim, loop }, ctx) => {
    if (!selection) return;
    if (trim || loop)
      ctx.addIssue({ code: "custom", path: ["selection"], message: "精确截取不能同时使用自动截取或交叉淡化" });
    const length = selection.end_ms - selection.start_ms;
    if (length <= 0 || selection.fade_in_ms + selection.fade_out_ms > length)
      ctx.addIssue({ code: "custom", path: ["selection", "end_ms"], message: "终点须晚于起点，淡入与淡出不能重叠" });
  });
type AudioConformParams = z.output<typeof AudioConformParams>;

const stringOf = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);

export const audioConformTask = defineComputeTask<{ source: InputItem; params: AudioConformParams }, ProductionOutput>({
  id: JOB_NAMESPACE + ".audio_conform",
  file: import.meta.url,
  export: "conformWork",
  transfer: ({ source }) => [source.content.buffer as ArrayBuffer],
});
/** 来源已由 Job 读取并验摘要；解码、规整、响度分析与报告都不再占主线程。 */
export async function conformWork({
  source,
  params,
}: {
  source: InputItem;
  params: AudioConformParams;
}): Promise<ProductionOutput> {
  const ctx = workContext;

  const production_usage = contentUsage(params.production_usage, [source]);
  const type = params.type ?? stringOf(source.attributes.type);
  if (type === undefined || !(type in AUDIO_TARGET_OF)) throw new Error(`source ${source.item_id} has no valid type`);
  const sourceFormat = sniffAudio(source.content) ?? "?";
  const done = await failing(ctx, () =>
    conformReference({
      type: type as AudioType,
      target_slot: params.target_slot ?? stringOf(source.attributes.target_slot),
      bytes: source.content,
      selection: params.selection,
      trim: params.trim,
      loop: params.loop,
      origin: step("来源", `音频「${String(source.attributes.name)}」`, [
        table("来源音频", [
          ["名称", String(source.attributes.name)],
          ["件", source.item_id],
          ["格式", sourceFormat],
          ["摘要", source.sha256.slice(0, 12)],
        ]),
      ]),
    }),
  );
  const model = stringOf(source.attributes.model);
  const category = params.category ?? stringOf(source.attributes.category);
  const slot = params.target_slot ?? stringOf(source.attributes.target_slot);
  const loopable = params.selection?.loopable ?? params.loop !== undefined;
  return {
    items: [
      {
        attributes: {
          name: params.name ?? String(source.attributes.name),
          production_usage,
          description: params.description ?? String(source.attributes.description),
          type,
          ...(category === undefined ? {} : { category }),
          ...(slot === undefined ? {} : { target_slot: slot }),
          loopable,
          ...(params.bpm === undefined ? {} : { bpm: params.bpm }),
          ...(params.musical_key === undefined ? {} : { musical_key: params.musical_key }),
          // 来源的生成模型只在恰好一件来源有值时继承（现在来源只有一件）。
          ...(model === undefined ? {} : { model }),
        },
        content: { bytes: done.bytes, media_type: SOUND_MEDIA_TYPE },
        report: report(done.blocks),
      },
    ],
  };
}

export const audioConform = defineJob({
  type: `${JOB_NAMESPACE}.audio_conform`,
  title: "规整已有音频",
  description: "将已有声音处理为可交付的 WAV，可截取片段或制作循环。保留来源，生成新的音频件。",
  kind: "PRODUCTION",
  product: "audio",
  max_items: 1,
  execution: "LEAF",
  inputs: ["derived_from"],
  errors: ["PIXEL_BUS_USAGE_NOT_ALLOWED", "PIXEL_BUS_AUDIO_UNUSABLE", "PIXEL_BUS_AUDIO_RANGE", "AUDIO_SILENT"],
  params: AudioConformParams,
  queue: "jobs.compute",
  async execute(ctx, params: AudioConformParams) {
    const source = await ctx.readInput("derived_from", 0);
    return await ctx.compute(audioConformTask, {
      params,
      source: { ...source, content: Uint8Array.from(source.content) },
    });
  },
});

// ---- 模型生成 ----------------------------------------------------------------------------------------------------

const SectionParam = z.strictObject({
  start_ms: z.int().min(0).meta({ title: "开始时间（毫秒）" }),
  end_ms: z.int().min(1).meta({ title: "结束时间（毫秒）" }),
  text: z.string().min(1).max(500).meta({ title: "段落描述" }),
});
const SpeakerParam = z.strictObject({
  name: z.string().min(1).max(40).meta({ title: "角色名称" }),
  voice: z.string().min(1).max(40).meta({ title: "音色标识" }),
});

/** 生成的参数：与平台 `audio.generate` 同名同义（ADR-0042 §7），原样交给它，模型不支持的由受理即拒；另记件的身份。 */
export const AudioGenerateParams = z.strictObject({
  production_usage: productionUsageParam,
  type: typeParam,
  prompt: z.string().min(1).max(4000).meta({ title: "提示词" }),
  name: nameParam,
  description: descriptionParam,
  target_slot: slotParam.optional(),
  category: categoryParam.optional(),
  language: z
    .string()
    .min(1)
    .max(VOICE_FIELD_MAX)
    .optional()
    .meta({ title: "语言", description: "语音件的语言，如 zh-CN" }),
  duration_ms: z
    .int()
    .min(1)
    .max(600_000)
    .optional()
    .meta({ title: "期望原声时长（毫秒）", description: "仅限支持时长参数的模型，保留实际返回的整段原声" }),
  lyrics: z.string().min(1).max(4000).optional().meta({ title: "歌词" }),
  instrumental: z.boolean().optional().meta({ title: "纯器乐" }),
  sections: z.array(SectionParam).min(1).max(32).optional().meta({ title: "按时间的段落" }),
  bpm: bpmParam,
  musical_key: keyParam,
  vocals: z.string().min(1).max(200).optional().meta({ title: "人声" }),
  speakers: z.array(SpeakerParam).min(1).max(2).optional().meta({ title: "说话人（最多 2 个）" }),
  style: z.string().min(1).max(500).optional().meta({ title: "说话风格" }),
  output_format: choice({ MP3: "MP3", WAV: "WAV" }).optional().meta({ title: "输出格式" }),
  model: z
    .string()
    .min(1)
    .optional()
    .meta({ title: "模型", description: "不填用游戏设置里该类型的默认模型；须属于该类型的供应商" }),
  image_references: z
    .array(itemRef("reference_image"))
    .min(1)
    .max(IMAGE_REFERENCES_MAX)
    .optional()
    .meta({ title: "图片参考", description: "只对能收图的模型；记成新件的来源" }),
});
type AudioGenerateParams = z.output<typeof AudioGenerateParams>;

const REQUEST_FIELDS = [
  "type",
  "prompt",
  "duration_ms",
  "lyrics",
  "instrumental",
  "sections",
  "bpm",
  "musical_key",
  "vocals",
  "speakers",
  "style",
  "output_format",
  "model",
] as const;

/** 报告里的请求：给了的字段，原样（对象写成 JSON）。 */
function requestTable(params: AudioGenerateParams, references: readonly InputItem[]): ReportBlock {
  const rows: [string, string][] = REQUEST_FIELDS.flatMap((key) => {
    const value = params[key];
    if (value === undefined) return [];
    return [[key, typeof value === "object" ? JSON.stringify(value) : String(value)] as [string, string]];
  });
  if (references.length > 0) rows.push(["image_references", references.map((r) => r.sha256.slice(0, 12)).join("、")]);
  return table("请求", rows);
}

/** 平台受理核对用：提示词只报长度，图片参考只报张数（SDK `AudioModelNeeds`）。 */
export const needsOf = (params: AudioGenerateParams, references: number) => ({
  type: params.type,
  prompt_length: params.prompt.length,
  duration_ms: params.duration_ms,
  image_references: references,
  lyrics: params.lyrics,
  instrumental: params.instrumental,
  sections: params.sections,
  bpm: params.bpm,
  musical_key: params.musical_key,
  vocals: params.vocals,
  speakers: params.speakers,
  style: params.style,
  output_format: params.output_format,
});

const CHILD_KEY = "audio";
/** 子 Job 带着这些码失败时，原码交还（它们讲的是模型与设置，不是这个 Job 的错）。 */
const PASSED_ON = ["AUDIO_MODEL_UNSUPPORTED", "AUDIO_PROMPT_TOO_LONG", "AUDIO_PROVIDER_NOT_SET"] as const;
const PURCHASE_STOPPERS = ["COST_UNKNOWN", "AUDIO_PURCHASE_HALTED"] as const;

type AudioGenerateInput = {
  params: AudioGenerateParams;
  bought: z.output<typeof GenerateResult>;
  clip: Evidence;
  references: InputItem[];
};
/** 生成只登记完整原声。后续每次选段单独提交规整任务，原声和生成报告保持不变。 */
function generatedSource({ params, bought, clip, references }: AudioGenerateInput): ProductionOutput {
  const type = params.type;
  const origin = step("生成", `${TYPE_TITLES[type]}，模型 ${bought.model}`, [
    {
      kind: "AUDIO",
      title: "生成的原始音频",
      clips: [{ label: "模型返回", source: { kind: "AUDIO_EVIDENCE", evidence_id: bought.evidence_id } }],
    },
    requestTable(params, references),
    table("结果", [
      ["模型", bought.model],
      ["格式", clip.media_type],
    ]),
    ...(bought.text === undefined
      ? []
      : [
          {
            kind: "LIST",
            title: "模型返回的歌词与结构",
            entries: bought.text.split("\n").filter((line) => line.trim() !== ""),
          } as const,
        ]),
  ]);
  const speaker = params.speakers?.[0];
  return {
    items: [
      {
        attributes: {
          name: params.name,
          production_usage: contentUsage(params.production_usage, references),
          description: params.description,
          type,
          ...(params.target_slot === undefined ? {} : { target_slot: params.target_slot }),
          ...(params.category === undefined ? {} : { category: params.category }),
          ...(params.bpm === undefined ? {} : { bpm: params.bpm }),
          ...(params.musical_key === undefined ? {} : { musical_key: params.musical_key }),
          ...(type === "VOICE"
            ? {
                transcript: params.prompt.slice(0, TRANSCRIPT_MAX),
                ...(speaker === undefined ? {} : { speaker: speaker.name, voice: speaker.voice }),
                ...(params.language === undefined ? {} : { language: params.language }),
              }
            : {}),
          model: bought.model,
        },
        content: { bytes: clip.content, media_type: clip.media_type },
        report: report([origin]),
      },
    ],
  };
}

export const audioGenerate = defineJob({
  type: `${JOB_NAMESPACE}.audio_generate`,
  title: "AI 生成音频",
  description:
    "描述想听到的声音，选择音效、音乐或语音，完整保留模型原声，可在音频工作台试听后另行截取和规整。使用真实供应商会产生费用，模型与请求可在生产记录中追溯。",
  kind: "PRODUCTION",
  product: "audio",
  max_items: 1,
  execution: "ORCHESTRATED",
  inputs: ["image_references"],
  child_types: [AUDIO_GENERATE],
  paid: true,
  errors: ["PIXEL_BUS_USAGE_NOT_ALLOWED", "PIXEL_BUS_AUDIO_NOT_BOUGHT", "PIXEL_BUS_AUDIO_RANGE"],
  params: AudioGenerateParams,
  examples: [
    {
      title: "关内音乐",
      params: {
        type: "MUSIC",
        prompt: "轻快温暖的木琴与拨弦，无人声，稳定节拍，适合循环",
        name: "春日车站",
        description: "关内背景音乐",
      },
    },
  ],
  timeout_ms: 1_200_000,
  async run(ctx, params: AudioGenerateParams) {
    // 购买前核对用途与类型，交付时长和循环只约束后续剪辑。
    await failing(ctx, () => targetAudioSpec(params.type, params.target_slot));
    const references: InputItem[] = [];
    for (let i = 0; i < (params.image_references?.length ?? 0); i += 1)
      references.push(await ctx.readInput("image_references", i));
    // 先问平台冻结的模型能不能做：不能就用本游戏的码结束，不买、不提交子 Job。
    contentUsage(params.production_usage, references);
    const problems = ctx.audioModelProblems(needsOf(params, references.length), params.model);
    if (problems.length > 0) return ctx.fail("AUDIO_MODEL_UNSUPPORTED", problems.join("；"));
    const request = {
      type: params.type,
      prompt: params.prompt,
      ...Object.fromEntries(
        (
          [
            "duration_ms",
            "lyrics",
            "instrumental",
            "sections",
            "bpm",
            "musical_key",
            "vocals",
            "speakers",
            "style",
            "output_format",
            "model",
          ] as const
        )
          .filter((key) => params[key] !== undefined)
          .map((key) => [key, params[key]]),
      ),
      ...(references.length === 0 ? {} : { image_references: references.map((r) => ({ sha256: r.sha256 })) }),
    };
    await ctx.submitChild(CHILD_KEY, AUDIO_GENERATE, request, { required: false });
    const child = (await ctx.awaitChildren([CHILD_KEY])).children[CHILD_KEY];
    if (child === undefined) throw new Error(`awaitChildren returned no outcome for ${CHILD_KEY}`);
    if (child.state !== "SUCCEEDED") {
      if ((PURCHASE_STOPPERS as readonly string[]).includes(child.code))
        return ctx.fail("AUDIO_PURCHASE_HALTED", `生成失败（${child.code}）`);
      if ((PASSED_ON as readonly string[]).includes(child.code))
        return ctx.fail(child.code, `生成失败（${child.code}）`);
      return ctx.fail("PIXEL_BUS_AUDIO_NOT_BOUGHT", `生成失败（${child.code}）`);
    }
    const bought = GenerateResult.parse(child.result);
    const clip = await ctx.readAudioEvidence(bought.evidence_id);
    return async () => generatedSource({ params, bought, clip, references });
  },
});

export const AUDIO_PRODUCTS = [audio] as const;
export const AUDIO_JOBS = [audioGenerate, audioSynthesize, audioConform] as const;
