// 音频类产品与它们的 Job（ERP4 ADR-0042 §1、§3、§7、§8、§12，M11 阶段 3a）：参考音频 `reference_audio`（导入，原样存）、
// 声音风格 `sound_style`（定版）、音效 `sfx` 与音乐 `music`（规范 WAV）。音效由本地合成（预设或配方）或「规整」参考音频产出，
// 音乐由「规整」参考音频产出（可截取、可循环）；模型生成等 `audio.generate` 合入后再接。规整的目标与上限是游戏令牌
// （`data/audio-conform.json`），工序身份与参数、原格式、增益与读数都写进报告（ADR-0023 §2：先结论，再按链路一步一节）。
import {
  type AttributeDeclaration,
  choice,
  defineJob,
  defineProduct,
  type InputItem,
  itemRef,
  REPORT_MEDIA_TYPE,
  type ReportBlock,
  z,
} from "@erp4/sdk";
import {
  AUDIO_LOOP_PROCESS,
  AUDIO_NORMALIZE_PROCESS,
  AUDIO_SYNTH_PROCESS,
  AUDIO_TRIM_PROCESS,
  AudioError,
  type AudioReadings,
  type ConformOptions,
  type ConformReadings,
  conformAudio,
  decodeAudio,
  encodeWav,
  loopCrossfade,
  measureAudio,
  type Pcm,
  sniffAudio,
  synthesize,
  trimPhrase,
} from "@erp4/sdk/audio";
import { type ConclusionRow, conclusionTable, step } from "../art/report-parts.ts";
import { SLOT_NAME } from "../skin/content.ts";
import { AUDIO_CATEGORIES } from "./categories.ts";
import {
  AUDIO_MAX_BYTES,
  encodeSoundStyle,
  measureMusic,
  measureSfx,
  REFERENCE_AUDIO_MEDIA_TYPES,
  SOUND_MEDIA_TYPE,
  SOUND_STYLE_FIELDS,
  SOUND_STYLE_MEDIA_TYPE,
  SOUND_STYLE_TEXT_MAX,
  type SoundStyleContent,
  validateReferenceAudio,
  validateSoundContent,
  validateSoundStyleContent,
} from "./content.ts";
import { conformWaveform, levelRuler, seamChart, spectrogramBlock } from "./report-charts.ts";
import { AUDIO_TOKENS, type AudioTarget, conformOptions, presetRecipe, SFX_PRESETS, type SfxPreset } from "./tokens.ts";

export * from "./categories.ts";
export * from "./content.ts";
export * from "./report-charts.ts";
export * from "./tokens.ts";

/** 一件声音风格最多几段参考音频。 */
export const SOUND_STYLE_REFERENCES_MAX = 8;
/** 名称与版本标签的长度上限。 */
const NAME_MAX = 60;
const LABEL_MAX = 40;
/** 描述（一两句话写听起来是什么）、来路、调性的长度上限；BPM 的范围。 */
const DESCRIPTION_MAX = 600;
const ORIGIN_MAX = 200;
const KEY_MAX = 20;
const BPM_RANGE = { min: 20, max: 400 } as const;
/** 每次规整最多取几件参考音频（一件）。 */
const DERIVED_MAX = 4;

// ---- 产品 --------------------------------------------------------------------------------------------------------

const name = {
  name: "name",
  title: "名称",
  type: "STRING",
  constraints: { min_length: 1, max_length: NAME_MAX },
  required: true,
  source: "GIVEN",
} as const;

/** 描述：一两句话写听起来是什么（件详情标题下与卡片次要文字显示，ADR-0042 §4）；槽的要求不抄到件上。 */
const description: AttributeDeclaration = {
  name: "description",
  title: "描述",
  type: "STRING",
  constraints: { min_length: 1, max_length: DESCRIPTION_MAX },
  required: true,
  source: "GIVEN",
  description: "一两句话写这段声音听起来是什么；槽的要求在游戏槽表里，不写在这",
};

export const referenceAudio = defineProduct({
  id: "reference_audio",
  title: "参考音频",
  description: "导入的音频原样存下（WAV、MP3、OGG），不进游戏：给声音风格作参考，或经「规整」产成音效、音乐",
  attributes: [
    { ...name, key: true, description: "短名，如「豆子落盒啵」；来路写在「来路」里" },
    description,
    {
      name: "origin",
      title: "来路",
      type: "STRING",
      constraints: { max_length: ORIGIN_MAX },
      required: false,
      source: "GIVEN",
      description: "如 gaa 的项目、键与版本；批量导入的键也写在这",
    },
  ],
  title_attribute: "name",
  description_attribute: "description",
  media: { content: REFERENCE_AUDIO_MEDIA_TYPES, max_bytes: AUDIO_MAX_BYTES },
  validate_content: validateReferenceAudio,
  importable: true,
  appearance: { icon: "SOUND", color: "GEEKBLUE" },
});

export const soundStyle = defineProduct({
  id: "sound_style",
  title: "声音风格",
  description: "定版的声音风格：选中的参考音频与音色、调性描述、禁止事项、提示词前缀；件 id 就是版本；不含响度",
  attributes: [
    name,
    {
      name: "label",
      title: "版本标签",
      type: "STRING",
      constraints: { min_length: 1, max_length: LABEL_MAX },
      required: true,
      source: "GIVEN",
      key: true,
      description: "只给人读，不查重",
    },
    {
      name: "reference_count",
      title: "参考段数",
      type: "INTEGER",
      constraints: { min: 1, max: SOUND_STYLE_REFERENCES_MAX },
      required: true,
      source: "GIVEN",
      key: true,
      description: "定版 Job 按实际绑定的参考音频件数写入，并核对与来源数一致",
    },
  ],
  title_attribute: "name",
  summary_attributes: ["label", "reference_count"],
  media: { content: [SOUND_STYLE_MEDIA_TYPE], report: [REPORT_MEDIA_TYPE], fields: SOUND_STYLE_FIELDS },
  sources: [
    {
      role: "references",
      title: "参考音频",
      product: "reference_audio",
      required: true,
      many: { min: 1, max: SOUND_STYLE_REFERENCES_MAX },
      required_on_restore: true,
      propagate: true,
    },
  ],
  validate_content: validateSoundStyleContent,
  appearance: { icon: "SOUND", color: "PURPLE" },
});

/** 分类（UCS 的 Category 一级名，取值在 `data/audio-categories.json`）：音效与音乐都有，必填。 */
const categoryAttribute: AttributeDeclaration = {
  name: "category",
  title: "分类",
  type: "ENUM",
  enum_values: AUDIO_CATEGORIES.map((c) => ({ value: c.key, title: `${c.title}（${c.ucs}）` })),
  required: true,
  source: "GIVEN",
  key: true,
  description: "照 UCS 的 Category 分类，取值只列本游戏槽表与 gaa 来源覆盖的类",
};

const slotAttribute: AttributeDeclaration = {
  name: "target_slot",
  title: "目标槽",
  type: "STRING",
  constraints: { min_length: 1, max_length: 80 },
  required: true,
  source: "GIVEN",
  key: true,
  description: "游戏槽表里的槽名；只用于筛选与分配时的优先顺序，不是硬条件",
};

const measured = (a: Omit<AttributeDeclaration, "required" | "source">): AttributeDeclaration => ({
  ...a,
  required: true,
  source: "MEASURED",
});

/** 音效与音乐共有的读数（`measureAudio`，ADR-0042 §8）。 */
const soundReadings: AttributeDeclaration[] = [
  measured({
    name: "duration_ms",
    title: "时长",
    type: "INTEGER",
    constraints: { min: 1 },
    unit: "ms",
    key: true,
  }),
  measured({ name: "channels", title: "声道", type: "INTEGER", constraints: { min: 1, max: 2 } }),
  measured({
    name: "loudness_lufs",
    title: "积分响度",
    type: "DECIMAL",
    constraints: { min: -100, max: 20 },
    unit: "LUFS",
    key: true,
    description: "BS.1770：K 加权、400 ms 块、双门限；不足 400 ms 补静音再量",
  }),
  measured({
    name: "true_peak_db",
    title: "真峰值",
    type: "DECIMAL",
    constraints: { min: -100, max: 20 },
    unit: "dBTP",
    key: true,
    description: "4 倍过采样",
  }),
  measured({
    name: "head_silence_ms",
    title: "首静音",
    type: "INTEGER",
    constraints: { min: 0 },
    unit: "ms",
    description: "开头低于 -60 dBFS 的时长",
  }),
  measured({
    name: "tail_silence_ms",
    title: "尾静音",
    type: "INTEGER",
    constraints: { min: 0 },
    unit: "ms",
    description: "结尾低于 -60 dBFS 的时长",
  }),
  measured({
    name: "waveform",
    title: "波形",
    type: "LIST",
    item_type: "DECIMAL",
    constraints: { min_items: 96, max_items: 96, min: 0, max: 1 },
    description: "96 段峰值（0–1），工作台画缩略波形",
  }),
];

const soundSources = (derivedFrom: string, derivedTitle: string, product: string) =>
  [
    // 模型生成时必绑声音风格；本地合成与规整的不带（同皮肤图 2a++）。
    { role: "sound_style", title: "声音风格", product: "sound_style", required: false },
    {
      role: derivedFrom,
      title: derivedTitle,
      product,
      required: false,
      many: { min: 1, max: DERIVED_MAX },
    },
    {
      role: "derived_from_reference_audio",
      title: "规整自参考音频",
      product: "reference_audio",
      required: false,
      many: { min: 1, max: DERIVED_MAX },
    },
  ] as const;

export const sfx = defineProduct({
  id: "sfx",
  title: "音效",
  description: "游戏里的短音效：规范 WAV（48 kHz 16 位单声道）；本地合成或规整参考音频而来",
  attributes: [
    { ...name, description: "短名，如「小人上车」" },
    description,
    slotAttribute,
    categoryAttribute,
    ...soundReadings,
  ],
  title_attribute: "name",
  description_attribute: "description",
  summary_attributes: ["duration_ms", "loudness_lufs"],
  media: { content: [SOUND_MEDIA_TYPE], report: [REPORT_MEDIA_TYPE], waveform: "waveform" },
  sources: soundSources("derived_from_sfx", "衍生自音效", "sfx"),
  validate_content: validateSoundContent,
  measure_content: measureSfx,
  appearance: { icon: "SOUND", color: "CYAN" },
});

export const music = defineProduct({
  id: "music",
  title: "音乐",
  description: "游戏里的背景音乐：规范 WAV（48 kHz 16 位立体声），可循环；规整参考音频而来",
  attributes: [
    { ...name, description: "短名，如「关内音乐」" },
    description,
    slotAttribute,
    categoryAttribute,
    {
      name: "loopable",
      title: "可循环",
      type: "BOOLEAN",
      required: true,
      source: "GIVEN",
      key: true,
      description: "做过循环交叉淡化，首尾可接",
    },
    {
      name: "bpm",
      title: "速度（BPM）",
      type: "INTEGER",
      constraints: BPM_RANGE,
      required: false,
      source: "GIVEN",
      key: true,
      description: "来自提示词或来源清单，给不出就空；暂不自动检测",
    },
    {
      name: "musical_key",
      title: "调性",
      type: "STRING",
      constraints: { max_length: KEY_MAX },
      required: false,
      source: "GIVEN",
      key: true,
      description: "如 C 大调；来自提示词或来源清单，给不出就空",
    },
    ...soundReadings,
    measured({
      name: "seam_level_db",
      title: "接缝电平差",
      type: "DECIMAL",
      constraints: { min: 0, max: 96 },
      unit: "dB",
      description: "首尾各 20 ms 的均方根电平差",
    }),
    measured({
      name: "seam_jump",
      title: "接缝跳变",
      type: "DECIMAL",
      constraints: { min: 0, max: 2 },
      description: "首尾拼接处的样本跳变",
    }),
  ],
  title_attribute: "name",
  description_attribute: "description",
  summary_attributes: ["duration_ms", "loudness_lufs"],
  media: {
    content: [SOUND_MEDIA_TYPE],
    report: [REPORT_MEDIA_TYPE],
    max_bytes: AUDIO_MAX_BYTES,
    waveform: "waveform",
    loop: "loopable",
  },
  sources: soundSources("derived_from_music", "衍生自音乐", "music"),
  validate_content: validateSoundContent,
  measure_content: measureMusic,
  appearance: { icon: "SOUND", color: "PURPLE" },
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
        error.code === "AUDIO_SILENT" ? "AUDIO_SILENT" : "BEAD_BUS2_AUDIO_UNUSABLE",
        `${error.code}：${error.message}`,
      );
    if (error instanceof RangeError) return ctx.fail("BEAD_BUS2_AUDIO_RANGE", error.message);
    throw error;
  }
}

const slotParam = z
  .string()
  .regex(SLOT_NAME)
  .meta({ title: "目标槽", description: "游戏槽表里的槽名，如 sfx.board；写进件的属性" });

/** 件的身份参数（ADR-0042 §4）：名称、描述、分类；各来路的默认不同，所以都可选，必填与否由各 Job 判。 */
const nameParam = z.string().min(1).max(NAME_MAX).meta({ title: "名称", description: "短名，如「小人上车」" });
const descriptionParam = z
  .string()
  .min(1)
  .max(DESCRIPTION_MAX)
  .meta({ title: "描述", description: "一两句话写听起来是什么；槽的要求不写在这" });
const categoryParam = choice(Object.fromEntries(AUDIO_CATEGORIES.map((c) => [c.key, `${c.title}（${c.ucs}）`]))).meta({
  title: "分类",
  description: "UCS 的 Category 分类，取值见游戏数据 audio-categories.json",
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

export const SfxSynthesizeParams = z
  .strictObject({
    target_slot: slotParam,
    name: nameParam.optional().meta({ description: "预设类别时默认取预设的标题；配方必填" }),
    description: descriptionParam.optional().meta({ description: "预设类别时默认取预设的描述；配方必填" }),
    category: categoryParam.optional().meta({ description: "预设类别时默认取预设的分类；配方必填" }),
    preset: choice(Object.fromEntries(SFX_PRESETS.map((p) => [p.name, p.title])))
      .optional()
      .meta({ title: "预设类别", description: "游戏预设表里的类别（本游戏的槽语义）；与「配方」二选一" }),
    recipe: RecipeParam.optional().meta({ title: "配方", description: "分层合成配方；与「预设类别」二选一" }),
    duration_seconds: z
      .number()
      .min(0.05)
      .max(10)
      .optional()
      .meta({ title: "时长（秒）", description: "只用于预设类别：覆盖预设的默认时长" }),
    seed: z
      .int()
      .min(0)
      .max(0xffffffff)
      .optional()
      .meta({ title: "随机种子", description: "只用于预设类别；同种子同声音" }),
  })
  .superRefine((p, issue) => {
    if ((p.preset === undefined) === (p.recipe === undefined))
      issue.addIssue({ code: "custom", path: ["preset"], message: "预设类别与配方必须二选一" });
    for (const field of ["name", "description", "category"] as const)
      if (p.recipe !== undefined && p[field] === undefined)
        issue.addIssue({ code: "custom", path: [field], message: "配方必须给名称、描述与分类" });
    if (p.recipe !== undefined && (p.duration_seconds !== undefined || p.seed !== undefined))
      issue.addIssue({ code: "custom", path: ["recipe"], message: "时长与种子只用于预设类别；配方里自带" });
  });
type SfxSynthesizeParams = z.output<typeof SfxSynthesizeParams>;

/** 合成件的身份：参数优先，预设补默认；配方三项必填（参数校验已保证，缺了是校验被绕过）。 */
function synthesizedIdentity(params: SfxSynthesizeParams, preset: SfxPreset | undefined) {
  const name = params.name ?? preset?.title;
  const description = params.description ?? preset?.description;
  const category = params.category ?? preset?.category;
  if (name === undefined || description === undefined || category === undefined)
    throw new Error("a recipe reached execution without name, description or category");
  return { name, description, category };
}

export const sfxSynthesize = defineJob({
  type: "bead_bus2.sfx_synthesize",
  title: "音效合成",
  description: "按游戏预设类别或分层配方本地合成一段音效，规整成规范 WAV（免费、确定性）",
  kind: "PRODUCTION",
  product: "sfx",
  max_items: 1,
  execution: "LEAF",
  errors: ["BEAD_BUS2_AUDIO_UNUSABLE"],
  params: SfxSynthesizeParams,
  async execute(ctx, params: SfxSynthesizeParams) {
    const preset = params.preset === undefined ? undefined : SFX_PRESETS.find((p) => p.name === params.preset);
    if (params.preset !== undefined && preset === undefined) throw new Error(`unknown preset ${params.preset}`);
    const recipe =
      preset === undefined
        ? (params.recipe as NonNullable<typeof params.recipe>)
        : presetRecipe(preset, { duration_seconds: params.duration_seconds, seed: params.seed });
    const options = conformOptions("sfx");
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
          attributes: { ...synthesizedIdentity(params, preset), target_slot: params.target_slot },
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
  },
});

// ---- 规整参考音频 ------------------------------------------------------------------------------------------------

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

/** 件的身份：参数给了用参数，没给继承参考音频（它的名称与描述必填，平台保证有）。 */
const inherited = (
  source: InputItem,
  params: { readonly name?: string | undefined; readonly description?: string | undefined; readonly category: string },
) => ({
  name: params.name ?? String(source.attributes.name),
  description: params.description ?? String(source.attributes.description),
  category: params.category,
});

const derivedFromReference = z
  .array(itemRef("reference_audio"))
  .min(1)
  .max(1)
  .meta({ title: "参考音频", description: "要规整的那一件导入的音频" });

/** 规整的身份参数：名称与描述默认继承来源参考音频，分类必填（参考音频没有分类）。 */
const conformIdentity = {
  name: nameParam.optional().meta({ description: "不填就继承参考音频的名称" }),
  description: descriptionParam.optional().meta({ description: "不填就继承参考音频的描述" }),
  category: categoryParam,
};

export const SfxConformParams = z.strictObject({
  target_slot: slotParam,
  ...conformIdentity,
  derived_from_reference_audio: derivedFromReference,
  trim: TrimParam,
});
type SfxConformParams = z.output<typeof SfxConformParams>;

export const MusicConformParams = z.strictObject({
  target_slot: slotParam,
  ...conformIdentity,
  bpm: z
    .int()
    .min(BPM_RANGE.min)
    .max(BPM_RANGE.max)
    .optional()
    .meta({ title: "速度（BPM）", description: "来自提示词或来源清单；不知道就不填" }),
  musical_key: z
    .string()
    .min(1)
    .max(KEY_MAX)
    .optional()
    .meta({ title: "调性", description: "如 C 大调；不知道就不填" }),
  derived_from_reference_audio: derivedFromReference,
  trim: TrimParam,
  loop: LoopParam,
});
type MusicConformParams = z.output<typeof MusicConformParams>;

interface ConformInput {
  readonly target: AudioTarget;
  readonly source: InputItem;
  readonly trim: { start_ms: number; length_ms: number; fade_ms: number } | undefined;
  readonly loop: { crossfade_ms: number } | undefined;
}

/** 解码 → 截取（可选）→ 规整 → 循环（可选）→ 写规范 WAV；报告记各步的工序身份、参数与读数。 */
async function conformReference(input: ConformInput) {
  const options = conformOptions(input.target);
  const decoded = await decodeAudio(input.source.content);
  const steps: ReportBlock[] = [];
  let pcm: Pcm = decoded.pcm;
  if (input.trim !== undefined) {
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
  const conformed = conformAudio(before, options);
  const conformedPcm = conformed.pcm;
  pcm = conformedPcm;
  if (input.loop !== undefined) {
    const loop = input.loop;
    const looped = loopCrossfade(pcm, loop.crossfade_ms);
    pcm = looped.pcm;
    steps.push(
      step(
        "循环",
        `交叉淡化 ${looped.readings.crossfade_ms} ms，接缝跳变 ${looped.readings.seam_jump_before} → ${looped.readings.seam_jump_after}`,
        [
          seamChart(pcm, {
            seam_level_db: looped.readings.seam_level_db_after,
            seam_jump: looped.readings.seam_jump_after,
          }),
          table("工序", [
            ["工序", processText(AUDIO_LOOP_PROCESS)],
            ["交叉淡化（ms）", loop.crossfade_ms],
          ]),
          table("接缝读数", [
            ["电平差前（dB）", looped.readings.seam_level_db_before],
            ["电平差后（dB）", looped.readings.seam_level_db_after],
            ["跳变前", looped.readings.seam_jump_before],
            ["跳变后", looped.readings.seam_jump_after],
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
  const origin = step("来源", `参考音频「${String(input.source.attributes.name)}」`, [
    table("参考音频", [
      ["名称", String(input.source.attributes.name)],
      ["件", input.source.item_id],
      ["格式", sniffAudio(input.source.content) ?? "?"],
      ["摘要", input.source.sha256.slice(0, 12)],
    ]),
  ]);
  return {
    bytes,
    blocks: [
      conclusionTable(conclusionRows(options, final, input.loop !== undefined)),
      levelRuler(levelSpec(options), conformed.readings, final),
      origin,
      ...steps,
      spectrogramStep(pcm),
    ],
  };
}

export const sfxConform = defineJob({
  type: "bead_bus2.sfx_conform",
  title: "音效规整",
  description:
    "把一件参考音频（可先按乐句截取）规整成规范 WAV 音效：解码、重采样、下混单声道、按目标响度归一、修首尾静音",
  kind: "PRODUCTION",
  product: "sfx",
  max_items: 1,
  execution: "LEAF",
  inputs: ["derived_from_reference_audio"],
  errors: ["BEAD_BUS2_AUDIO_UNUSABLE", "BEAD_BUS2_AUDIO_RANGE"],
  params: SfxConformParams,
  async execute(ctx, params: SfxConformParams) {
    const source = await ctx.readInput("derived_from_reference_audio", 0);
    const done = await failing(ctx, () =>
      conformReference({ target: "sfx", source, trim: params.trim, loop: undefined }),
    );
    return {
      items: [
        {
          attributes: { ...inherited(source, params), target_slot: params.target_slot },
          content: { bytes: done.bytes, media_type: SOUND_MEDIA_TYPE },
          report: report(done.blocks),
        },
      ],
    };
  },
});

export const musicConform = defineJob({
  type: "bead_bus2.music_conform",
  title: "音乐规整",
  description: "把一件参考音频（可先按乐句截取、可做循环交叉淡化）规整成规范 WAV 音乐：保留立体声，按目标响度归一",
  kind: "PRODUCTION",
  product: "music",
  max_items: 1,
  execution: "LEAF",
  inputs: ["derived_from_reference_audio"],
  errors: ["BEAD_BUS2_AUDIO_UNUSABLE", "BEAD_BUS2_AUDIO_RANGE"],
  params: MusicConformParams,
  async execute(ctx, params: MusicConformParams) {
    const source = await ctx.readInput("derived_from_reference_audio", 0);
    const done = await failing(ctx, () =>
      conformReference({ target: "music", source, trim: params.trim, loop: params.loop }),
    );
    return {
      items: [
        {
          attributes: {
            ...inherited(source, params),
            target_slot: params.target_slot,
            loopable: params.loop !== undefined,
            ...(params.bpm === undefined ? {} : { bpm: params.bpm }),
            ...(params.musical_key === undefined ? {} : { musical_key: params.musical_key }),
          },
          content: { bytes: done.bytes, media_type: SOUND_MEDIA_TYPE },
          report: report(done.blocks),
        },
      ],
    };
  },
});

// ---- 声音风格定版 ------------------------------------------------------------------------------------------------

const text = (title: string, description: string) =>
  z.string().max(SOUND_STYLE_TEXT_MAX).default("").meta({ title, description });

export const SoundStyleFinalizeParams = z.strictObject({
  name: z.string().min(1).max(NAME_MAX).meta({ title: "名称" }),
  label: z.string().min(1).max(LABEL_MAX).meta({ title: "版本标签", description: "只给人读，如 v1、偏暖" }),
  references: z
    .array(itemRef("reference_audio"))
    .min(1)
    .max(SOUND_STYLE_REFERENCES_MAX)
    .meta({ title: "参考音频", description: "按顺序；供人试听、写提示词前缀时对照" }),
  timbre: text("音色与调性", "这套声音是什么样子（给人读，也可写进提示词前缀）"),
  forbidden: text("禁止事项", "生成时并在提示词最后，如「参考只学音色，不照搬旋律」"),
  prompt_prefix: text("提示词前缀", "生成时放在提示词最前"),
});

const summaryOf = (value: string) => (value === "" ? "（空）" : value);

function finalizeReport(references: readonly InputItem[], content: SoundStyleContent): ReportBlock[] {
  return [
    conclusionTable([
      {
        item: "参考音频",
        requirement: `1–${SOUND_STYLE_REFERENCES_MAX} 段`,
        measured: `${references.length} 段`,
        verdict: "通过",
      },
    ]),
    step("定版", `选了 ${references.length} 段参考，写入音色与调性、禁止事项与提示词前缀`, [
      {
        kind: "TABLE",
        title: "选中的参考",
        columns: [
          { key: "order", label: "顺序" },
          { key: "name", label: "名称" },
          { key: "format", label: "格式" },
          { key: "item", label: "件" },
        ],
        rows: references.map((r, i) => ({
          order: i + 1,
          name: String(r.attributes.name),
          format: sniffAudio(r.content) ?? "?",
          item: r.item_id,
        })),
      },
      {
        kind: "TABLE",
        title: "写入的说明",
        columns: [
          { key: "field", label: "字段" },
          { key: "value", label: "内容" },
        ],
        rows: SOUND_STYLE_FIELDS.map((f) => ({ field: f.title, value: summaryOf(content[f.key]) })),
      },
    ]),
  ];
}

export const soundStyleFinalize = defineJob({
  type: "bead_bus2.sound_style_finalize",
  title: "声音风格定版",
  description: "选参考音频、写音色与调性、禁止事项与提示词前缀，定版成一件声音风格（件 id 即版本）",
  kind: "PRODUCTION",
  product: "sound_style",
  max_items: 1,
  execution: "LEAF",
  inputs: ["references"],
  params: SoundStyleFinalizeParams,
  async execute(ctx, params) {
    // 读实际绑定的参考（直到没有），段数写进属性；与参数里的件数对不上是平台违约，不落件。
    const references: InputItem[] = [];
    for (let i = 0; ; i += 1) {
      const reference = await ctx.readOptionalInput("references", i);
      if (reference === null) break;
      references.push(reference);
    }
    if (references.length !== params.references.length)
      throw new Error(`bound ${references.length} references, the parameters name ${params.references.length}`);
    const content: SoundStyleContent = {
      timbre: params.timbre,
      forbidden: params.forbidden,
      prompt_prefix: params.prompt_prefix,
    };
    return {
      items: [
        {
          attributes: { name: params.name, label: params.label, reference_count: references.length },
          content: { bytes: encodeSoundStyle(content), media_type: SOUND_STYLE_MEDIA_TYPE },
          report: report(finalizeReport(references, content)),
        },
      ],
    };
  },
});

export const AUDIO_PRODUCTS = [referenceAudio, soundStyle, sfx, music] as const;
export const AUDIO_JOBS = [soundStyleFinalize, sfxSynthesize, sfxConform, musicConform] as const;
