// C1 借鉴 Structured Outputs 的定长 JSON 输出，文本模型直接写最终色板矩阵。
// https://developers.openai.com/api/docs/guides/structured-outputs
import { defineJob, z } from "@erp4/sdk";
import { PALETTE } from "../../../../shared/core/palette.ts";
import { JOB_NAMESPACE } from "../../../../shared/game.ts";
import { ART_TITLE_MAX } from "../../../job-schemas.ts";
import { TEXTS_GENERATE, type TextsGenerateRequest, TextsResult } from "../../jobs.ts";
import { step } from "../../report-parts.ts";
import { artSizeByKey, LAB_SIZES } from "../../sizes.ts";
import { type ChainInfo, finishSingle, sizeParam } from "../kit.ts";

const size = artSizeByKey(LAB_SIZES[0]);
export const DirectMatrix = z.strictObject({
  rows: z
    .array(
      z
        .string()
        .length(size.width)
        .regex(new RegExp(`^[${PALETTE.map((p) => p.key).join("")}]+$`)),
    )
    .length(size.height),
});
const info: ChainInfo = {
  key: "art_lab_direct",
  title: "实验 · 文字直绘像素矩阵",
  version: 1,
  source_kind: "generated",
};

export function directRequest(brief: string): TextsGenerateRequest {
  const { $schema: _dialect, ...schema } = z.toJSONSchema(DirectMatrix);
  return {
    messages: [
      {
        role: "system",
        content: [
          `Draw a complete bead picture as exactly ${size.height} strings, each exactly ${size.width} palette characters.`,
          "Each character is one final cell. Rows run top to bottom, characters left to right. Do not output drawing commands, code, gaps or compression.",
          `Use ${size.colors.min} to ${Math.min(16, size.colors.max)} well-separated colors. Choose a recognizable silhouette with a dark or contrasting continuous outline, broad color regions, readable one- or two-cell eyes, and a quiet background.`,
          "Compose for the final grid from the start. Keep the subject, action and props readable. Avoid fine texture, lettering and detail that cannot fit in one cell. Return only the structured rows.",
          `Palette keys, names and colors: ${JSON.stringify(PALETTE.map(({ key, title, hex }) => ({ key, title, hex })))}`,
        ].join("\n"),
      },
      { role: "user", content: brief },
    ],
    output: { kind: "JSON", name: "bead_matrix", schema },
    max_output_tokens: 8_000,
    reasoning_effort: "low",
  };
}

const job = defineJob({
  type: `${JOB_NAMESPACE}.${info.key}`,
  title: info.title,
  description: "远端文字模型直接输出 38×52 色板字符矩阵，严格验收行列与颜色后交给统一评估器，不缩放、不补格。",
  kind: "PRODUCTION",
  execution: "ORCHESTRATED",
  product: "artwork",
  max_items: 1,
  paid: true,
  child_types: [TEXTS_GENERATE],
  errors: ["PIXEL_BUS_WRITE_FAILED", "PIXEL_BUS_WRITE_INVALID", "PIXEL_BUS_ARTWORK_NOT_ADMITTED"],
  params: z.strictObject({
    size: sizeParam(LAB_SIZES),
    name: z.string().trim().min(1).max(ART_TITLE_MAX).meta({ title: "画作名称" }),
    brief: z.string().trim().min(1).max(1600).meta({ title: "创作要求", "x-widget": "multiline" }),
  }),
  steps: [
    { key: "request", title: "准备矩阵绘图要求" },
    { key: "validate", title: "验收最终像素矩阵" },
  ],
  examples: [
    {
      title: "原格直绘三明治",
      params: {
        name: "笑脸三明治",
        brief: "大三角三明治居中，深棕轮廓，面包、番茄、生菜夹层清楚，两只黑眼睛，蓝天草地。",
      },
      diagram: {
        edges: [
          { source: "step:request", target: `child:${TEXTS_GENERATE}` },
          { source: `child:${TEXTS_GENERATE}`, target: "step:validate" },
        ],
      },
    },
  ],
  timeout_ms: 600_000,
  async run(ctx, p) {
    const request = await ctx.step("request", async () => directRequest(p.brief));
    await ctx.submitChild("matrix", TEXTS_GENERATE, { ...request }, { required: false });
    const child = (await ctx.awaitChildren(["matrix"])).children.matrix;
    if (child === undefined) throw Error("matrix child is missing");
    if (child.state !== "SUCCEEDED") return ctx.fail("PIXEL_BUS_WRITE_FAILED", `矩阵绘图失败（${child.code}）`);
    const result = TextsResult.parse(child.result);
    const grid = await ctx.step("validate", async () => {
      const parsed = DirectMatrix.safeParse(result.output);
      if (!parsed.success)
        return ctx.fail(
          "PIXEL_BUS_WRITE_INVALID",
          parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("；"),
        );
      return { width: size.width, height: size.height, rows: parsed.data.rows };
    });
    return finishSingle(
      ctx,
      info,
      p,
      ctx.seed(),
      {
        title: p.name,
        grid,
        fidelity: null,
        exact: true,
        detail: "文字模型直接给出最终网格，逐格保留，不补格、不缩放、不合色。",
      },
      {
        before: [
          step("矩阵绘图依据", result.model, [
            {
              kind: "LIST",
              title: "提示词与实际矩阵",
              entries: [result.model, ...request.messages.map((m) => m.content), JSON.stringify(result.output)],
            },
          ]),
        ],
      },
    );
  },
});

export const labDirect = { info, job };
