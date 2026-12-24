// 每轮每个用途一个稳定子任务。根任务冻结设计，子任务保留实际展开的配方。
import { AudioDesignSchema, audioActivation, choice, defineJob, z } from "@erp4/sdk";
import { JOB_NAMESPACE } from "../../shared/game.ts";
import design from "../export/audio-design.json" with { type: "json" };
import { deliveryContract } from "../export/contract.ts";
import { AudioSynthesizeParams } from "./index.ts";
import { presetRecipe, SFX_PRESETS } from "./tokens.ts";

export const audioDesign = AudioDesignSchema.parse(design);
export const activation = audioActivation(audioDesign, deliveryContract);
const targets = new Map(
  deliveryContract.definition.slots
    .filter((s) => s.product_id === "audio" && s.spec.type === "SFX")
    .map((s) => [s.name, s.spec.max_duration_ms as number]),
);
const sound = z.strictObject({
  key: choice(
    Object.fromEntries(audioDesign.cues.filter((cue) => targets.has(cue.key)).map((cue) => [cue.key, cue.name])),
  ).meta({
    title: "声音用途",
    description: "选择已登记的音效用途，音乐需单独生成或导入",
  }),
  brief: z.string().trim().min(1).max(4000).meta({ title: "本次设计" }),
  preset: choice(Object.fromEntries(SFX_PRESETS.map((p) => [p.name, p.title]))).meta({ title: "合成预设" }),
  duration_seconds: z
    .number()
    .min(0.05)
    .max(10)
    .optional()
    .meta({ title: "时长（秒）", description: "未填时取预设时长和用途上限中较短者" }),
});
const params = z
  .strictObject({
    activation: z
      .string()
      .refine((a) => a === activation, "声音合同已变更，请刷新")
      .meta({
        title: "声音合同",
        default: activation,
        "x-parameter-role": "CONTRACT_ACTIVATION",
        description: "提交时校验声音设计和交付合同。旧配置需要重新核对。",
      }),
    direction_id: z.string().trim().min(1).max(120).meta({
      title: "设计方向标识",
      description: "用同一个标识追踪这组候选，如 soft-toy。试听和选型在音频工作台进行。",
    }),
    style: z
      .string()
      .trim()
      .min(1)
      .max(4000)
      .meta({ title: "共同风格", description: "记录这组声音的统一听感。实际音色由各用途的合成预设决定。" }),
    rounds: z
      .int()
      .min(1)
      .max(5)
      .meta({ title: "每个用途的候选数", description: "每个用途制作几轮，轮间音高略有变化；全部用途合计最多 50 件。" }),
    entries: z.array(sound).min(1).max(50).meta({ title: "用途清单" }),
  })
  .superRefine((p, ctx) => {
    if (p.entries.length * p.rounds > 50) ctx.addIssue({ code: "custom", message: "一次最多制作 50 件" });
    const seen = new Set<string>();
    p.entries.forEach(({ key, duration_seconds }, i) => {
      const limit = targets.get(key);
      if (!limit || seen.has(key) || (duration_seconds !== undefined && duration_seconds * 1000 > limit))
        ctx.addIssue({
          code: "custom",
          path: ["entries", i],
          message: "需要不重复的已登记短音用途，且时长不能超过合同上限",
        });
      seen.add(key);
    });
  });
const result = z.strictObject({
  entries: z.array(
    z.strictObject({
      key: z.string(),
      round: z.int(),
      job_id: z.string(),
      item_id: z.string().nullable(),
      code: z.string().nullable(),
    }),
  ),
});
export const audioBatch = defineJob({
  type: `${JOB_NAMESPACE}.audio_batch`,
  title: "成组试制音效",
  description:
    "按同一设计方向为多个声音用途本地合成候选。每个用途可制作多轮，保留各轮声音和失败原因，供试听后混搭选择。",
  kind: "COMPOSITE",
  products: ["audio"],
  execution: "ORCHESTRATED",
  child_types: [`${JOB_NAMESPACE}.audio_synthesize`],
  errors: ["PIXEL_BUS_AUDIO_UNUSABLE"],
  params,
  result,
  async run(ctx, p) {
    const tasks = [];
    const seed = ctx.seed();
    for (let round = 1; round <= p.rounds; round++) {
      for (const [index, entry] of p.entries.entries()) {
        const preset = SFX_PRESETS.find((v) => v.name === entry.preset);
        const cue = audioDesign.cues.find((c) => c.key === entry.key);
        const limit = targets.get(entry.key);
        if (!preset || !cue || !limit) return ctx.fail("PIXEL_BUS_AUDIO_UNUSABLE", "未找到音效预设或目标用途");
        const pitch = 2 ** ((round - 1) / 24);
        const recipe = presetRecipe(
          { ...preset, start_hz: preset.start_hz * pitch, end_hz: preset.end_hz * pitch },
          {
            duration_seconds: entry.duration_seconds ?? Math.min(preset.duration_seconds, limit / 1000),
            seed: (seed + (round - 1) * p.entries.length + index) >>> 0,
          },
        );
        const input = AudioSynthesizeParams.parse({
          target_slot: entry.key,
          recipe,
          category: preset.category,
          name: `${cue.name} · ${preset.title} · 第 ${round} 轮`,
          description: preset.description,
        });
        tasks.push({ call: `r${round}_s${index + 1}`, key: entry.key, round, input });
      }
    }
    for (const task of tasks)
      await ctx.submitChild(task.call, `${JOB_NAMESPACE}.audio_synthesize`, task.input, { required: false });
    const { children } = await ctx.awaitChildren(tasks.map((t) => t.call));
    const entries = tasks.map(({ key, round, call }) => {
      const child = children[call];
      if (!child) throw Error(`Missing audio job ${call}`);
      const item =
        child.state === "SUCCEEDED"
          ? z.object({ items: z.tuple([z.object({ item_id: z.string() })]) }).parse(child.result).items[0].item_id
          : null;
      return { key, round, job_id: child.job_id, item_id: item, code: child.state === "SUCCEEDED" ? null : child.code };
    });
    if (entries.every((e) => !e.item_id))
      return ctx.fail("PIXEL_BUS_AUDIO_UNUSABLE", "本批次没有成功的候选，请查看各子任务");
    return { entries };
  },
});
