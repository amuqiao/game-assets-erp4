import { defineTool, z } from "@erp4/sdk";
import { BATCH_ENTRIES_MAX, Seed32 } from "../job-schemas.ts";
import { admitLevel, canonicalJson, effectiveSpecOf, productionSteps } from "../make/admit.ts";
import { levelEntrySeed } from "../make/batch-seed.ts";
import { SpecArg, specOf } from "../spec.ts";

const Result = z.strictObject({
  ok: z.boolean(),
  resolved_seed: Seed32,
  summary: z.string(),
  problems: z.array(z.string()),
  spec_digest: z.string().nullable(),
  effective_spec: z.string().nullable(),
  size: z.string().nullable(),
  source_colors: z.int().nullable(),
  colors: z.int().nullable(),
  beads: z.int().nullable(),
  cars: z.int().nullable(),
  columns: z.int().nullable(),
  steps: z.tuple([z.int(), z.int()]).nullable(),
});

export const levelPreflightTool = defineTool({
  name: "level_preflight",
  title: "关卡生产预分析",
  description:
    "输入已选画作件的原始 PNG，与正式出关共用准入。固定种子后冻结合色、拆车、目标和摘要。只检查参数、颜色与步数可行性，不求解、不付费。提交时使用同一种子与参数。",
  input: z
    .strictObject({
      png_base64: z
        .string()
        .min(1)
        .max(699052)
        .regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/)
        .meta({ title: "画作 PNG", description: "512 KiB 内 PNG 的 base64，不带 data URL 前缀" }),
      spec: SpecArg,
      mechanisms: z.enum(["none", "light", "medium", "heavy"]).default("none"),
      seed: Seed32.optional(),
      batch: z
        .strictObject({
          seed: Seed32,
          index: z
            .int()
            .min(0)
            .max(BATCH_ENTRIES_MAX - 1),
        })
        .optional(),
    })
    .superRefine((params, ctx) => {
      if (params.seed === undefined && params.batch === undefined)
        ctx.addIssue({ code: "custom", path: ["seed"], message: "单次预检须填写种子，批量预检须填写批量种子和行号" });
    }),
  output: Result,
  run: ({ png_base64, spec, mechanisms, seed: explicitSeed, batch }) => {
    const seed = batch ? levelEntrySeed(batch.seed, batch.index, explicitSeed) : explicitSeed;
    if (seed === undefined) throw Error("Missing preflight seed");
    const result = admitLevel(Buffer.from(png_base64, "base64"), specOf(spec), BigInt(seed), mechanisms);
    if (!result.ok)
      return {
        ok: false,
        resolved_seed: seed,
        summary: result.detail,
        problems: [result.detail],
        spec_digest: null,
        effective_spec: null,
        size: null,
        source_colors: null,
        colors: null,
        beads: null,
        cars: null,
        columns: null,
        steps: null,
      };
    const a = result.admission;
    const beads = a.fleet.reduce((sum, car) => sum + car.seats, 0);
    const steps = productionSteps(a.fleet.length, a.resolved.mechanisms);
    return {
      ok: true,
      resolved_seed: seed,
      summary: `${a.artwork.width}×${a.artwork.height}，${beads} 名乘客，原画 ${a.sourceColors} 色 → ${a.n} 色，${a.fleet.length} 辆车、${a.resolved.columns} 列，派车 ${steps[0]}–${steps[1]} 步。座位上限 ${a.resolved.seatCap}。难度与可解性待生成评测。`,
      problems: [],
      spec_digest: a.specDigest,
      effective_spec: canonicalJson(effectiveSpecOf(a.resolved)),
      size: a.size,
      source_colors: a.sourceColors,
      colors: a.n,
      beads,
      cars: a.fleet.length,
      columns: a.resolved.columns,
      steps: [steps[0], steps[1]] as [number, number],
    };
  },
  examples: [{ png_base64: "AA==", spec: "starter", mechanisms: "none", seed: 1 }],
});
