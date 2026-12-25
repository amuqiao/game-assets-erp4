// 两种实验只有取图、规整与评估流程相同。设计字段、提示词和处理方法由每条配方自己选择。
import { choice, defineJob, evidenceRef, z } from "@erp4/sdk";
import { decodePng, PngError } from "@erp4/sdk/png";
import { JOB_NAMESPACE } from "../../../../shared/game.ts";
import { ART_TITLE_MAX } from "../../../job-schemas.ts";
import { IMAGES_GENERATE } from "../../jobs.ts";
import { processArtwork, type RestoreOutcome } from "../../processing.ts";
import { step } from "../../report-parts.ts";
import { artSizeByKey, LAB_SIZES } from "../../sizes.ts";
import { buyImage } from "../buy-image.ts";
import { type ChainInfo, finishSingle, sizeParam } from "../kit.ts";
import { bead } from "./bead.ts";
import { sketch } from "./sketch.ts";

function imageLab<S extends z.core.$ZodLooseShape>(recipe: {
  key: string;
  version: number;
  processor: "erp4" | "illustration";
  title: string;
  description: string;
  shape: S;
  example: Record<string, string>;
  prompt: (p: z.output<z.ZodObject<S, z.core.$strict>>) => string;
}) {
  const { processor } = recipe;
  const info: ChainInfo = { key: recipe.key, title: recipe.title, version: recipe.version, source_kind: "generated" };
  const params = z
    .strictObject({
      size: sizeParam(LAB_SIZES),
      name: z.string().trim().min(1).max(ART_TITLE_MAX).meta({ title: "画作名称" }),
      design: z.strictObject(recipe.shape).optional().meta({
        title: "新图设计",
        description: "填写本实验的设计后生成一张原图，不调用文字模型。回放已有原图时留空。",
      }),
      evidence: evidenceRef().optional().meta({
        title: "复用原图",
        description: "填写已有原图证据 ID，仅执行本实验的规整与评估，不产生新图费用。与新图设计二选一。",
        "x-parameter-role": "REPLAY_EVIDENCE",
      }),
      quality: choice({ low: "低", medium: "中", high: "高" })
        .default("low")
        .meta({ title: "生成质量", description: "仅新图生成使用，质量越高费用通常越高。" }),
    })
    .superRefine((p, c) => {
      if ((p.design === undefined) === (p.evidence === undefined))
        c.addIssue({ code: "custom", path: ["design"], message: "请填写新图设计或复用原图证据，二选一" });
    });
  const job = defineJob({
    type: `${JOB_NAMESPACE}.${recipe.key}`,
    title: info.title,
    description: `${recipe.description} 新图调用一次生图，复用原图不调用模型。`,
    kind: "PRODUCTION",
    execution: "ORCHESTRATED",
    product: "artwork",
    max_items: 1,
    paid: true,
    child_types: [IMAGES_GENERATE],
    errors: ["PIXEL_BUS_NO_CANDIDATE", "PIXEL_BUS_ARTWORK_NOT_ADMITTED"],
    params,
    steps: [
      { key: "prompt", title: "确定绘制要求" },
      { key: "restore", title: "规整到 38×52" },
    ],
    examples: [
      {
        title: "新绘笑脸三明治",
        params: { size: LAB_SIZES[0], name: "笑脸三明治", design: recipe.example },
        diagram: {
          edges: [
            { source: "step:prompt", target: `child:${IMAGES_GENERATE}` },
            { source: `child:${IMAGES_GENERATE}`, target: "step:restore" },
          ],
        },
      },
      {
        title: "复用原图，仅规整",
        params: { size: LAB_SIZES[0], name: "原图回放", evidence: "00000000-0000-4000-8000-000000000001" },
        diagram: { edges: [{ source: "step:prompt", target: "step:restore" }] },
      },
    ],
    timeout_ms: 900_000,
    async run(ctx, p) {
      const size = artSizeByKey(p.size);
      const prompt = await ctx.step("prompt", async () => (p.design === undefined ? null : recipe.prompt(p.design)));
      const origin =
        p.evidence !== undefined
          ? { id: p.evidence, model: "复用原图，仅验证规整" }
          : await buyImage(ctx, p, size, prompt === null ? null : { prompt, background: "opaque" });
      const result = await ctx.step("restore", async (): Promise<RestoreOutcome> => {
        const { content } = await ctx.readEvidence(origin.id);
        try {
          return processArtwork(processor, decodePng(content), size, 16);
        } catch (error) {
          if (!(error instanceof PngError)) throw error;
          return { ok: false, problem: `原图无法读取：${error.code}` };
        }
      });
      if (!result.ok) return ctx.fail("PIXEL_BUS_ARTWORK_NOT_ADMITTED", result.problem);
      return finishSingle(
        ctx,
        info,
        p,
        ctx.seed(),
        { ...result.candidate, title: p.name, exact: true },
        {
          before: [
            step("实验依据", origin.model, [
              {
                kind: "IMAGES",
                title: "规整前原图",
                images: [{ label: origin.model, source: { kind: "EVIDENCE", evidence_id: origin.id } }],
              },
              {
                kind: "LIST",
                title: "原图与处理",
                entries: [
                  `原图证据 ${origin.id}`,
                  `规整方式 ${processor}，颜色上限 16`,
                  result.candidate.detail,
                  ...(prompt === null ? [] : [prompt]),
                ],
              },
            ]),
          ],
        },
      );
    },
  });
  return { info, job };
}
export const labBead = imageLab(bead);
export const labSketch = imageLab(sketch);
