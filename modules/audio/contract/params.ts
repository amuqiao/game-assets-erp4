// The structured, provider-neutral parameters of `audio.generate` (ADR-0042 §7): the adapter renders them per model, the
// model's capability dictionary accepts or refuses them. `audio.custom` takes the same minus the image references.
import { z } from "zod";
import { AUDIO_OUTPUT_FORMATS, AudioTypeSchema } from "./schemas.ts";

/** The longest clip the contract accepts at all (ten minutes); a model's own limit is its capability. */
export const AUDIO_DURATION_MAX_MS = 600_000;
export const AUDIO_PROMPT_MAX = 4000;

const Section = z.strictObject({
  start_ms: z.int().min(0).max(AUDIO_DURATION_MAX_MS),
  end_ms: z.int().min(1).max(AUDIO_DURATION_MAX_MS),
  text: z.string().min(1).max(500),
});

const Speaker = z.strictObject({ name: z.string().min(1).max(40), voice: z.string().min(1).max(40) });

export const AudioGenerateParams = z.strictObject({
  type: AudioTypeSchema.meta({
    title: "类型",
    description: "SFX 音效、MUSIC 音乐、VOICE 语音（各用设置里对应的供应商与模型）",
  }),
  prompt: z.string().min(1).max(AUDIO_PROMPT_MAX).meta({ title: "提示词" }),
  duration_ms: z
    .int()
    .min(100)
    .max(AUDIO_DURATION_MAX_MS)
    .optional()
    .meta({ title: "时长（毫秒）", description: "超出所选模型能力即拒；固定时长的模型出它的长度，由产件截取" }),
  image_references: z
    .array(z.strictObject({ sha256: z.string().regex(/^[0-9a-f]{64}$/) }))
    .min(1)
    .max(10)
    .optional()
    .meta({ title: "图片参考", description: "原件摘要；只能是根 Job 受理时绑定的参考（ADR-0042 §6）" }),
  lyrics: z.string().min(1).max(AUDIO_PROMPT_MAX).optional().meta({ title: "歌词" }),
  instrumental: z.boolean().optional().meta({ title: "纯器乐" }),
  sections: z.array(Section).min(1).max(32).optional().meta({ title: "按时间的段落" }),
  bpm: z.int().min(20).max(300).optional().meta({ title: "速度（BPM）" }),
  musical_key: z.string().min(1).max(40).optional().meta({ title: "调性", description: "如 G major" }),
  vocals: z.string().min(1).max(200).optional().meta({ title: "人声" }),
  speakers: z.array(Speaker).min(1).max(2).optional().meta({ title: "说话人（最多 2 个）" }),
  style: z.string().min(1).max(500).optional().meta({ title: "说话风格" }),
  output_format: z.enum(AUDIO_OUTPUT_FORMATS).optional().meta({ title: "输出格式" }),
  model: z.string().min(1).optional().meta({ title: "模型（须属于该类型冻结的供应商）" }),
});
export type AudioGenerateParams = z.output<typeof AudioGenerateParams>;

/** What an `audio.generate` returns: the evidence, the model it ran on, and the text the model wrote (lyrics, structure). */
export const AudioGenerateResult = z.strictObject({
  evidence_id: z.string(),
  model: z.string(),
  text: z.string().optional(),
});
export type AudioGenerateResult = z.output<typeof AudioGenerateResult>;
