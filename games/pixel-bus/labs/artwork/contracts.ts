// 实验室只处理文件与评估。候选是否采用由 ERP4 的人工审核决定。
import { z } from "@erp4/sdk";
import { PROCESSORS } from "../../src/server/art/processing.ts";
import { SIZE_KEYS, SIZE_PRESETS } from "../../src/shared/sizes.ts";

const Id = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,79}$/);
export const LabSource = z.strictObject({
  usage: z.enum(["candidate", "reference"]),
  strategy: z.string().min(1).max(120),
  version: z.string().min(1).max(160),
  description: z.string().min(1).max(2000),
  prompt: z.string().max(20000).optional(),
  creative_card: z.uuid().optional(),
  role: z.enum(["whole", "sprite", "backdrop"]).default("whole"),
  cost_usd: z.number().nonnegative().nullable(),
  license: z.string().min(1).max(300).optional(),
});
const common = { id: Id, title: z.string().min(1).max(40), source: LabSource };
export const LabInput = z.discriminatedUnion("kind", [
  z.strictObject({ ...common, kind: z.literal("unavailable"), error: z.string().min(1) }),
  z.strictObject({ ...common, kind: z.literal("file"), file: z.string().min(1) }),
  z.strictObject({ ...common, kind: z.literal("grid"), file: z.string().min(1) }),
  z.strictObject({ ...common, kind: z.literal("chibi"), seed: z.int().min(0).max(0xffffffff) }),
]);
export const PROCESSOR_IDS = [...PROCESSORS, "perfect_pixel"] as const;
export const LabOptions = z.strictObject({
  run_id: Id,
  size: z.enum(SIZE_KEYS),
  colors: z
    .int()
    .min(Math.min(...SIZE_PRESETS.map((s) => s.colors.min)))
    .max(Math.max(...SIZE_PRESETS.map((s) => s.colors.max)))
    .optional(),
  processors: z
    .array(z.enum(PROCESSOR_IDS))
    .min(1)
    .refine((a) => new Set(a).size === a.length, "规整器重复"),
});
export const LabPlan = LabOptions.extend({
  version: z.literal(1),
  transparent: z.boolean().optional(),
  samples: z.array(LabInput).min(1).max(500),
}).superRefine((p, ctx) => {
  if (new Set(p.samples.map((s) => s.id)).size !== p.samples.length)
    ctx.addIssue({ code: "custom", path: ["samples"], message: "样本编号重复" });
});
const Sha256 = z.string().regex(/^[0-9a-f]{64}$/);
// 输出文件路径均相对于当前 run，不能越出报告目录。
const File = z.string().regex(/^[a-z0-9][a-z0-9_.-]*\.png$/);
const Evaluation = z.strictObject({
  admitted: z.boolean(),
  problems: z.array(z.string()),
  picture_model: z.string(),
  picture_hit: z.boolean(),
  picture_loss: z.number().nonnegative(),
  readings: z.record(z.string(), z.number().nullable()),
});
export const LabResult = z
  .strictObject({
    processor: z.enum(PROCESSOR_IDS),
    version: z.string(),
    status: z.enum(["READY", "REJECTED", "FAILED"]),
    file: File.optional(),
    sha256: Sha256.optional(),
    actual_size: z.tuple([z.int().positive(), z.int().positive()]).optional(),
    evaluation: Evaluation.optional(),
    error: z.string().optional(),
  })
  .superRefine((r, ctx) => {
    if (
      r.status === "READY" &&
      (!r.file ||
        !r.sha256 ||
        !r.version ||
        r.error !== undefined ||
        r.evaluation?.admitted !== true ||
        r.evaluation.problems.length !== 0)
    )
      ctx.addIssue({ code: "custom", message: "READY 必须有合格评估、文件与摘要" });
    if (r.status !== "READY" && !r.error) ctx.addIssue({ code: "custom", message: "拒收或失败必须有原因" });
  });
export const LabManifest = z.strictObject({
  version: z.literal(1),
  run_id: Id,
  size: z.enum(SIZE_KEYS),
  colors: z.int().positive(),
  transparent: z.boolean(),
  samples: z.array(
    z
      .strictObject({
        id: Id,
        title: z.string(),
        source: LabSource,
        original: z.strictObject({ file: File, sha256: Sha256 }).optional(),
        error: z.string().optional(),
        results: z.array(LabResult),
      })
      .superRefine((s, ctx) => {
        if (!s.original && !s.error) ctx.addIssue({ code: "custom", message: "来源必须有原件或失败原因" });
        if (s.error && s.results.length) ctx.addIssue({ code: "custom", message: "来源失败不能有规整结果" });
        if (new Set(s.results.map((r) => r.processor)).size !== s.results.length)
          ctx.addIssue({ code: "custom", message: "结果规整器重复" });
      }),
  ),
});
export type Plan = z.output<typeof LabPlan>;
export type Input = z.output<typeof LabInput>;
export type Manifest = z.output<typeof LabManifest>;
export type Result = z.output<typeof LabResult>;
