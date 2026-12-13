// The audio providers and their models (ADR-0042 §7): a dictionary in code, not a gateway. Facts come from the provider's
// documentation at the time of integration (Lyria 3 and Gemini TTS on the Gemini Interactions API). Each model's entry is its
// capability dictionary: a request outside it is refused at admission (`AUDIO_MODEL_UNSUPPORTED`, `AUDIO_PROMPT_TOO_LONG`),
// never degraded. A model without a price in `pricing.ts` does not belong here.
import type { z } from "zod";
import type { AudioModelNeeds } from "../contract/index.ts";
import { AUDIO_DURATION_MAX_MS, AUDIO_PROMPT_MAX } from "../contract/params.ts";
import type { AudioModelCapabilities, AudioProvider, AudioType } from "../contract/schemas.ts";

export type ModelCapabilities = z.output<typeof AudioModelCapabilities>;

export interface ModelEntry {
  readonly id: string;
  readonly title: string;
  /** The request timeout of this model: a long song is generated on one held connection (ADR-0042 §7). */
  readonly timeout_ms: number;
  readonly capabilities: ModelCapabilities;
}

export interface ProviderEntry {
  readonly id: AudioProvider;
  readonly title: string;
  /** The first model is the provider's default. */
  readonly models: readonly ModelEntry[];
}

/** The 30 prebuilt voices of Gemini TTS. */
export const GEMINI_TTS_VOICES = [
  "Zephyr",
  "Puck",
  "Charon",
  "Kore",
  "Fenrir",
  "Leda",
  "Orus",
  "Aoede",
  "Callirrhoe",
  "Autonoe",
  "Enceladus",
  "Iapetus",
  "Umbriel",
  "Algieba",
  "Despina",
  "Erinome",
  "Algenib",
  "Rasalgethi",
  "Laomedeia",
  "Achernar",
  "Alnilam",
  "Schedar",
  "Gacrux",
  "Pulcherrima",
  "Achird",
  "Zubenelgenubi",
  "Vindemiatrix",
  "Sadachbia",
  "Sadaltager",
  "Sulafat",
] as const;

const NO_SPEECH = { style: false, max_speakers: 0, voices: [] as string[] };
const MUSIC_FEATURES = { lyrics: true, sections: true, tempo_and_key: true, ...NO_SPEECH };

export const PROVIDERS: readonly ProviderEntry[] = [
  {
    id: "GEMINI",
    title: "Google Gemini 音频（Lyria 音乐、Gemini 语音）",
    models: [
      // Lyria 3 Clip returns a fixed 30 s MP3 (or WAV on request); the product cuts it to the length it needs.
      {
        id: "lyria-3-clip-preview",
        title: "Lyria 3 Clip（固定 30 秒）",
        timeout_ms: 180_000,
        capabilities: {
          types: ["SFX", "MUSIC"],
          max_image_references: 10,
          max_duration_ms: 30_000,
          fixed_duration: true,
          output_formats: ["MP3", "WAV"],
          max_prompt_chars: 2000,
          ...MUSIC_FEATURES,
        },
      },
      // The full-length model: the length follows the prompt up to the dictionary's limit (the first real call checks
      // it); longer is cut by the product.
      {
        id: "lyria-3.5",
        title: "Lyria 3.5（整曲）",
        timeout_ms: 300_000,
        capabilities: {
          types: ["SFX", "MUSIC"],
          max_image_references: 10,
          max_duration_ms: 180_000,
          fixed_duration: false,
          output_formats: ["MP3", "WAV"],
          max_prompt_chars: 4000,
          ...MUSIC_FEATURES,
        },
      },
      // Preview; a fallback until its first real call has been checked.
      {
        id: "lyria-3-pro-preview",
        title: "Lyria 3 Pro（预览版）",
        timeout_ms: 300_000,
        capabilities: {
          types: ["MUSIC"],
          max_image_references: 10,
          max_duration_ms: 180_000,
          fixed_duration: false,
          output_formats: ["MP3", "WAV"],
          max_prompt_chars: 4000,
          ...MUSIC_FEATURES,
        },
      },
      // Speech: the length follows the text (priced per audio token), the file is raw L16 the adapter wraps as WAV.
      {
        id: "gemini-3.8-flash-tts",
        title: "Gemini 3.8 Flash 语音（TTS）",
        timeout_ms: 180_000,
        capabilities: {
          types: ["VOICE"],
          max_image_references: 0,
          max_duration_ms: null,
          fixed_duration: false,
          output_formats: ["WAV"],
          lyrics: false,
          sections: false,
          tempo_and_key: false,
          style: true,
          max_speakers: 2,
          voices: [...GEMINI_TTS_VOICES],
          max_prompt_chars: 4000,
        },
      },
    ],
  },
  {
    id: "FAKE",
    title: "假供应商（免费，确定性合成音）",
    models: [
      {
        id: "fake-audio",
        title: "确定性合成音",
        timeout_ms: 180_000,
        capabilities: {
          types: ["SFX", "MUSIC", "VOICE"],
          max_image_references: 10,
          max_duration_ms: AUDIO_DURATION_MAX_MS,
          fixed_duration: false,
          output_formats: ["WAV"],
          lyrics: true,
          sections: true,
          tempo_and_key: true,
          style: true,
          max_speakers: 2,
          voices: [...GEMINI_TTS_VOICES],
          max_prompt_chars: AUDIO_PROMPT_MAX,
        },
      },
    ],
  },
];

/** The longest request timeout of any model (the worker's drain bound and `kill_timeout` must exceed it). */
export const MAX_MODEL_TIMEOUT_MS = Math.max(...PROVIDERS.flatMap((p) => p.models.map((m) => m.timeout_ms)));

export function providerEntry(id: AudioProvider): ProviderEntry {
  const entry = PROVIDERS.find((p) => p.id === id);
  if (entry === undefined) throw new Error(`Unknown audio provider ${id}`);
  return entry;
}

export function hasModel(provider: AudioProvider, model: string): boolean {
  return providerEntry(provider).models.some((m) => m.id === model);
}

export function modelEntry(provider: AudioProvider, model: string): ModelEntry {
  const entry = providerEntry(provider).models.find((m) => m.id === model);
  if (entry === undefined) throw new Error(`Audio provider ${provider} has no model ${model}`);
  return entry;
}

/** Whether `model` of `provider` serves `type` (V4 checks it for each pair's default model). */
export function servesType(provider: AudioProvider, model: string, type: AudioType): boolean {
  return modelEntry(provider, model).capabilities.types.includes(type);
}

export type AudioProblemCode = "AUDIO_MODEL_UNSUPPORTED" | "AUDIO_PROMPT_TOO_LONG";
export interface AudioProblem {
  readonly code: AudioProblemCode;
  readonly message: string;
}

/**
 * Why the model cannot serve `needs`, as `{ code, message }` (empty when it can). An unknown model is a wiring bug
 * (checked when the setting is saved).
 */
export function unsupported(provider: AudioProvider, model: string, needs: AudioModelNeeds): AudioProblem[] {
  const { capabilities: c } = modelEntry(provider, model);
  const problems: AudioProblem[] = [];
  const refuse = (message: string) => problems.push({ code: "AUDIO_MODEL_UNSUPPORTED", message });
  if (!c.types.includes(needs.type)) refuse(`模型 ${model} 不服务类型 ${needs.type}`);
  if (needs.duration_ms !== undefined) {
    if (c.max_duration_ms === null) refuse(`模型 ${model} 的时长由文本决定，不能指定时长`);
    else if (needs.duration_ms > c.max_duration_ms)
      refuse(`模型 ${model} 最长 ${c.max_duration_ms} 毫秒，这次要 ${needs.duration_ms} 毫秒`);
  }
  if ((needs.image_references ?? 0) > c.max_image_references)
    refuse(`模型 ${model} 最多 ${c.max_image_references} 张图片参考，这次 ${needs.image_references} 张`);
  if (needs.lyrics !== undefined && !c.lyrics) refuse(`模型 ${model} 不支持歌词`);
  if (needs.instrumental !== undefined && !c.lyrics) refuse(`模型 ${model} 不支持纯器乐开关`);
  if (needs.vocals !== undefined && !c.lyrics) refuse(`模型 ${model} 不支持人声描述`);
  if (needs.sections !== undefined && !c.sections) refuse(`模型 ${model} 不支持按时间的段落`);
  if ((needs.bpm !== undefined || needs.musical_key !== undefined) && !c.tempo_and_key)
    refuse(`模型 ${model} 不支持速度与调性`);
  if (needs.style !== undefined && !c.style) refuse(`模型 ${model} 不支持说话风格`);
  if (needs.speakers !== undefined) {
    if (needs.speakers.length > c.max_speakers)
      refuse(`模型 ${model} 最多 ${c.max_speakers} 个说话人，这次 ${needs.speakers.length} 个`);
    for (const speaker of needs.speakers)
      if (!c.voices.includes(speaker.voice)) refuse(`模型 ${model} 没有音色 ${speaker.voice}`);
  }
  if (needs.output_format !== undefined && !c.output_formats.includes(needs.output_format))
    refuse(`模型 ${model} 不能输出 ${needs.output_format}`);
  if (needs.prompt_length > c.max_prompt_chars)
    problems.push({
      code: "AUDIO_PROMPT_TOO_LONG",
      message: `模型 ${model} 的提示词最多 ${c.max_prompt_chars} 字，这次 ${needs.prompt_length} 字`,
    });
  return problems;
}
