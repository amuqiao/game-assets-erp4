// 每轮每个用途一个稳定子任务。根任务冻结设计，子任务保留实际展开的配方。
import {
  AudioDesignSchema,
  audioActivation,
  choice,
  defineJob,
  itemRef,
  type OrchestrationContext,
  z,
} from "@erp4/sdk";
import { JOB_NAMESPACE } from "../../shared/game.ts";
import { inheritedProductionUsageParam, productionUsageParam } from "../content-usage.ts";
import design from "../export/audio-design.json" with { type: "json" };
import { deliveryContract } from "../export/contract.ts";
import { AudioConformParams, AudioGenerateParams, AudioSynthesizeParams, needsOf } from "./index.ts";
import { AudioSpec } from "./slot-spec.ts";
import { presetRecipe, SFX_PRESETS } from "./tokens.ts";

export const audioDesign = AudioDesignSchema.parse(design);
export const activation = audioActivation(audioDesign, deliveryContract);
const cues = new Map(
  audioDesign.cues.map((cue) => {
    const slot = deliveryContract.definition.slots.find((s) => s.name === cue.key && s.product_id === "audio");
    const spec = AudioSpec.parse(slot?.spec);
    if (!spec.max_duration_ms) throw Error("Missing audio duration");
    return [cue.key, { ...cue, ...spec, limit: spec.max_duration_ms }] as const;
  }),
);
const targets = new Map([...cues.values()].filter((cue) => cue.type === "SFX").map((cue) => [cue.key, cue.limit]));
const sound = z.strictObject({
  key: choice(
    Object.fromEntries(audioDesign.cues.filter((cue) => targets.has(cue.key)).map((cue) => [cue.key, cue.name])),
  ).meta({
    title: "声音用途",
    description: "本地合成只支持短音效，音乐可使用模型生成或外部导入",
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
const shared = {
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
};
const params = z
  .strictObject({
    production_usage: productionUsageParam,
    ...shared,
    tone: choice({ natural: "自然", soft: "柔和", bright: "明亮" })
      .optional()
      .meta({ title: "整体音色", description: "控制起音、衰减与音高。留空为自然音色。" }),
    style: z
      .string()
      .trim()
      .min(1)
      .max(4000)
      .meta({ title: "共同风格", description: "记录这组声音的统一听感。实际声音由预设、整体音色和轮次共同决定。" }),
    rounds: z.int().min(1).max(5).meta({
      title: "每个用途的候选数",
      description: "每个用途制作几轮，轮间改变起音、音高和衰减；全部用途合计最多 50 件。",
    }),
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
  title: "本地成组试制音效",
  description:
    "按同一设计方向为多个声音用途本地合成候选。每个用途可制作多轮，保留各轮声音和失败原因，供试听后混搭选择。",
  kind: "COMPOSITE",
  products: ["audio"],
  execution: "ORCHESTRATED",
  child_types: [`${JOB_NAMESPACE}.audio_synthesize`],
  errors: ["PIXEL_BUS_AUDIO_UNUSABLE", "PIXEL_BUS_AUDIO_INTERRUPTED"],
  params,
  examples: [
    {
      title: "两种用途各合成两轮",
      params: {
        activation,
        direction_id: "soft-toy",
        style: "柔和有弹性的玩具声",
        tone: "soft",
        rounds: 2,
        entries: [
          { key: "sfx.car.start", preset: "car_roll", brief: "轻快滚动，短促收尾" },
          { key: "sfx.board.2", preset: "board", brief: "第二位乘客落座" },
        ],
      },
    },
  ],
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
        const timbre = tones[p.tone ?? "natural"];
        const variation = variations[round - 1];
        if (!variation) throw Error("Missing audio variation");
        const pitch = 2 ** ((variation.pitch + timbre.pitch) / 12);
        const recipe = presetRecipe(
          {
            ...preset,
            start_hz: preset.start_hz * pitch,
            end_hz: preset.end_hz * pitch,
            decay_seconds: preset.decay_seconds * timbre.decay * variation.decay,
          },
          {
            duration_seconds: entry.duration_seconds ?? Math.min(preset.duration_seconds, limit / 1000),
            seed: (seed + (round - 1) * p.entries.length + index) >>> 0,
          },
        );
        const input = AudioSynthesizeParams.parse({
          target_slot: entry.key,
          production_usage: p.production_usage,
          recipe: {
            ...recipe,
            layers: recipe.layers.map((layer) => ({ ...layer, attack_seconds: timbre.attack * variation.attack })),
          },
          category: preset.category,
          name: `${cue.name} · ${preset.title} · 第 ${round} 轮`,
          description: preset.description,
        });
        tasks.push({ call: `r${round}_s${index + 1}`, key: entry.key, round, input });
      }
    }
    return runGroup(ctx, tasks, `${JOB_NAMESPACE}.audio_synthesize`, false);
  },
});

const tones = {
  natural: { pitch: 0, decay: 1, attack: 0.005 },
  soft: { pitch: -2, decay: 1.16, attack: 0.012 },
  bright: { pitch: 2, decay: 0.78, attack: 0.002 },
};
const variations = [
  { pitch: 0, decay: 1, attack: 1 },
  { pitch: 0.5, decay: 0.83, attack: 0.8 },
  { pitch: -0.5, decay: 1.17, attack: 1.14 },
  { pitch: 1, decay: 1.08, attack: 0.65 },
  { pitch: -1, decay: 0.91, attack: 1.26 },
];

interface Candidate {
  call: string;
  key: string;
  round: number;
  input: Record<string, unknown>;
}
async function runGroup(
  ctx: Pick<OrchestrationContext<unknown>, "submitChild" | "awaitChildren" | "fail">,
  tasks: Candidate[],
  type: string,
  paid: boolean,
) {
  const entries: z.output<typeof result>["entries"] = [];
  // 购买逐个等待，任何必需子任务失败即由引擎终止本次尝试。免费批量可以部分成功。
  for (const group of paid ? tasks.map((task) => [task]) : [tasks]) {
    for (const task of group) await ctx.submitChild(task.call, type, task.input, { required: paid });
    const { children } = await ctx.awaitChildren(group.map((t) => t.call));
    for (const { key, round, call } of group) {
      const child = children[call];
      if (!child) throw Error("Missing audio child");
      const item_id =
        child.state === "SUCCEEDED"
          ? z.object({ items: z.tuple([z.object({ item_id: z.string() })]) }).parse(child.result).items[0].item_id
          : null;
      entries.push({
        key,
        round,
        job_id: child.job_id,
        item_id,
        code: child.state === "SUCCEEDED" ? null : child.code,
      });
    }
    if (!paid && entries.every((e) => !e.item_id)) {
      if (Object.values(children).every((c) => c.state !== "SUCCEEDED" && c.retryable))
        return ctx.fail("PIXEL_BUS_AUDIO_INTERRUPTED", "音频子任务暂时中断，可在生产记录重试");
      return ctx.fail("PIXEL_BUS_AUDIO_UNUSABLE", "本批次没有成功的候选，请查看各子任务");
    }
  }
  return { entries };
}

const identity = {
  key: choice(Object.fromEntries(audioDesign.cues.map((c) => [c.key, c.name]))).meta({ title: "声音用途" }),
  brief: sound.shape.brief,
};
const source = z.strictObject({
  ...identity,
  source: itemRef("audio").meta({ title: "已入库的音频原件" }),
  start_ms: z.int().min(0).max(3600000).optional().meta({ title: "截取起点（毫秒）" }),
});
const request = z.strictObject({
  ...identity,
  model: AudioGenerateParams.shape.model,
  duration_ms: AudioGenerateParams.shape.duration_ms,
});
const plan = { ...shared, style: z.string().trim().min(1).max(4000).meta({ title: "共同风格" }) };
const LOOP_FADE_MS = 250;
// trimPhrase 最早从目标时长的 70% 处截断。预留两段交叉淡化，实际波形仍由工序验收。
const MIN_LOOP_MS = Math.ceil((2 * LOOP_FADE_MS) / 0.7);
const variants = [
  "忠实呈现设计要求",
  "保持辨识度，变化音色质感",
  "变化节奏重音，保持用途清晰",
  "减少层次，保留主要动机",
  "增强节奏对比，不增加音量",
];
function cueOf(key: string) {
  const cue = cues.get(key);
  if (!cue) throw Error("Unregistered audio target");
  return cue;
}
function processing(key: string, start_ms = 0) {
  const cue = cueOf(key);
  return {
    target_slot: key,
    type: cue.type,
    trim: { start_ms, length_ms: cue.limit, fade_ms: cue.loop ? 0 : Math.min(12, Math.round(cue.limit * 0.06)) },
    ...(cue.loop ? { loop: { crossfade_ms: LOOP_FADE_MS } } : {}),
  };
}
function generatedInput(style: string, e: z.output<typeof request>, round: number) {
  const cue = cueOf(e.key);
  const prompt = [
    audioDesign.intent,
    style,
    cue.name,
    cue.trigger,
    cue.purpose,
    ...cue.requirements,
    ...cue.avoid.map((v) => "避免" + v),
    e.brief,
    variants[round - 1],
    cue.loop
      ? "纯音乐，可无缝循环，结尾与开头自然衔接"
      : `只制作一次独立音效，起音紧凑，主要动作控制在 ${cue.limit} 毫秒内`,
  ].join("。");
  return {
    ...processing(e.key),
    name: `${cue.name} · 第 ${round} 轮`,
    description: cue.purpose,
    prompt,
    ...(e.model ? { model: e.model } : {}),
    ...(e.duration_ms ? { duration_ms: e.duration_ms } : {}),
  };
}
const unique = (p: { entries: { key: string }[] }) => new Set(p.entries.map((e) => e.key)).size === p.entries.length;
const generateParams = z
  .strictObject({
    production_usage: productionUsageParam,
    ...plan,
    rounds: params.shape.rounds.meta({
      title: "每个用途的候选数",
      description: "每轮会调整生成提示，每个候选独立计费。全部用途合计最多 50 件。",
    }),
    entries: z.array(request).min(1).max(50).meta({ title: "生成清单" }),
  })
  .refine(unique, "同批用途不能重复")
  .superRefine((p, ctx) => {
    if (p.entries.length * p.rounds > 50) {
      ctx.addIssue({ code: "custom", message: "一次最多制作 50 件" });
      return;
    }
    p.entries.forEach((entry, i) => {
      if (cueOf(entry.key).loop && entry.duration_ms !== undefined && entry.duration_ms < MIN_LOOP_MS) {
        ctx.addIssue({
          code: "custom",
          path: ["entries", i, "duration_ms"],
          message: `循环音乐需要预留截取与交叉淡化时间，请至少填写 ${MIN_LOOP_MS} 毫秒`,
        });
        return;
      }
      for (let round = 1; round <= p.rounds; round++) {
        const checked = AudioGenerateParams.safeParse(generatedInput(p.style, entry, round));
        if (!checked.success) {
          ctx.addIssue({
            code: "custom",
            path: ["entries", i],
            message: checked.error.issues.map((issue) => issue.message).join("；"),
          });
          break;
        }
      }
    });
  });
const conformParams = z
  .strictObject({
    production_usage: inheritedProductionUsageParam,
    ...plan,
    rounds: z.literal(1).default(1).meta({ title: "每项只规整一次" }),
    entries: z.array(source).min(1).max(50).meta({ title: "规整清单" }),
  })
  .refine(unique, "同批用途不能重复");
const batchBase = {
  kind: "COMPOSITE",
  products: ["audio"],
  execution: "ORCHESTRATED",
  result,
  errors: ["PIXEL_BUS_AUDIO_UNUSABLE", "PIXEL_BUS_AUDIO_INTERRUPTED"],
} as const;
const generateType = JOB_NAMESPACE + ".audio_generate";
const conformType = JOB_NAMESPACE + ".audio_conform";
export const audioGenerateBatch = defineJob({
  ...batchBase,
  type: JOB_NAMESPACE + ".audio_generate_batch",
  title: "模型成组生成音频",
  paid: true,
  description: "按声音合同拼接共同风格、用途设计和轮次提示，逐件生成音效或音乐。每轮每项都可能计费，失败即停止。",
  child_types: [generateType],
  params: generateParams,
  examples: [
    {
      title: "逐件生成两种声音",
      params: {
        activation,
        direction_id: "wood",
        style: "轻柔木质敲击，短尾音",
        rounds: 1,
        entries: [
          { key: "sfx.car.start", brief: "木轮快速滚出，轻微上扬" },
          { key: "sfx.board", brief: "落座时清脆的一下木琴" },
        ],
      },
    },
  ],
  async run(ctx, p) {
    const tasks: Candidate[] = [];
    for (let round = 1; round <= p.rounds; round++)
      for (const [i, e] of p.entries.entries()) {
        const input = AudioGenerateParams.parse({
          ...generatedInput(p.style, e, round),
          production_usage: p.production_usage,
        });
        const problems = ctx.audioModelProblems(needsOf(input, 0), input.model);
        if (problems.length)
          return ctx.fail("AUDIO_MODEL_UNSUPPORTED", cueOf(e.key).name + " · " + problems.join("；"));
        tasks.push({ call: `r${round}_s${i + 1}`, round, key: e.key, input });
      }
    return runGroup(ctx, tasks, generateType, true);
  },
});
export const audioConformBatch = defineJob({
  ...batchBase,
  type: JOB_NAMESPACE + ".audio_conform_batch",
  title: "批量规整已有音频",
  paid: false,
  description: "为已入库的原件指定用途和截取起点，按目标时长、声道、响度和循环要求规整。风格与设计仅用于留档。",
  child_types: [conformType],
  params: conformParams,
  examples: [
    {
      title: "两件分别截取（需选择原件）",
      params: {
        activation,
        direction_id: "toy-cut",
        style: "保留原始音色",
        entries: [
          { key: "sfx.car.start", brief: "保留起步瞬间", source: "示例发车音频件", start_ms: 0 },
          { key: "sfx.board", brief: "去掉开头空白", source: "示例落座音频件", start_ms: 100 },
        ],
      },
    },
  ],
  async run(ctx, p) {
    const tasks = p.entries.map((e, i) => ({
      call: `s${i + 1}`,
      key: e.key,
      round: 1,
      input: AudioConformParams.parse({
        ...processing(e.key, e.start_ms),
        ...(p.production_usage === undefined ? {} : { production_usage: p.production_usage }),
        derived_from: [e.source],
        name: cueOf(e.key).name,
      }),
    }));
    return runGroup(ctx, tasks, conformType, false);
  },
});
