// C2 以受约束的绘图指令生成原生网格，不消费创意卡。参考与实验分类由实验目录登记。
// https://developers.openai.com/api/docs/guides/structured-outputs
import { defineJob, z } from "@erp4/sdk";
import { PALETTE } from "../../../../shared/core/palette.ts";
import { JOB_NAMESPACE } from "../../../../shared/game.ts";
import { ART_TITLE_MAX } from "../../../job-schemas.ts";
import { TEXTS_GENERATE, type TextsGenerateRequest, TextsResult } from "../../jobs.ts";
import { step } from "../../report-parts.ts";
import { LAB_SIZES } from "../../sizes.ts";
import { type ChainInfo, finishSingle, sizeParam } from "../kit.ts";
import { Drawing, drawCommands, INSTRUCT_EXAMPLE } from "./instruct-draw.ts";

const info: ChainInfo = {
  key: "art_lab_instruct",
  title: "实验 · 文字绘图指令",
  version: 1,
  source_kind: "generated",
};
const params = z
  .strictObject({
    size: sizeParam(LAB_SIZES),
    name: z.string().trim().min(1).max(ART_TITLE_MAX).meta({ title: "画作名称" }),
    brief: z.string().trim().min(1).max(1600).optional().meta({
      title: "创作要求",
      description: "文字模型直接设计轮廓、色块与构图，返回本实验的绘图指令。与离线指令二选一。",
      "x-widget": "multiline",
    }),
    commands: z.string().trim().min(1).max(30_000).optional().meta({
      title: "离线绘图指令",
      description: "粘贴 background 与 shapes 组成的 JSON，只绘制并评估，不调用模型。与创作要求二选一。",
      "x-widget": "multiline",
    }),
  })
  .superRefine((p, c) => {
    if ((p.brief === undefined) === (p.commands === undefined))
      c.addIssue({ code: "custom", path: ["brief"], message: "请填写创作要求或离线绘图指令，二选一" });
  });

/** 参考 OpenAI Structured Outputs，只提交平台文本子 Job，不直接调用供应商。 */
export function instructionRequest(brief: string): TextsGenerateRequest {
  const { $schema: _dialect, ...schema } = z.toJSONSchema(Drawing);
  return {
    messages: [
      {
        role: "system",
        content: [
          "Design a complete 38-column by 52-row bead picture using the supplied drawing schema.",
          "The origin is at the top left. x ranges from 0 to 37, y from 0 to 51. All coordinates are integers.",
          "background fills the whole canvas. shapes paint in order, later shapes cover earlier shapes.",
          "RECT and ELLIPSE use inclusive upper-left x1,y1 and lower-right x2,y2. LINE connects its two endpoints with a 1-cell stroke.",
          "Build a clearly recognizable large subject, with a dark or contrasting silhouette and broad color areas. Keep eyes and the single action readable at the final cell size. Use a quiet background, limited props and no lettering.",
          "Choose 8 to 16 well-separated palette colors. Avoid neighboring near-identical colors. Use at most 128 shapes. Return only the structured drawing, never code.",
          `Palette keys, names and colors: ${JSON.stringify(PALETTE.map(({ key, title, hex }) => ({ key, title, hex })))}`,
        ].join("\n"),
      },
      { role: "user", content: brief },
    ],
    output: { kind: "JSON", name: "bead_drawing", schema },
    max_output_tokens: 12_000,
    reasoning_effort: "low",
  };
}

const job = defineJob({
  type: `${JOB_NAMESPACE}.${info.key}`,
  title: info.title,
  description: "文字模型输出受限图形指令，直接绘制 38×52 原格画作。也可回放离线指令，再统一评估和人工审核。",
  kind: "PRODUCTION",
  execution: "ORCHESTRATED",
  product: "artwork",
  max_items: 1,
  paid: true,
  child_types: [TEXTS_GENERATE],
  errors: ["PIXEL_BUS_WRITE_FAILED", "PIXEL_BUS_WRITE_INVALID", "PIXEL_BUS_ARTWORK_NOT_ADMITTED"],
  params,
  steps: [
    { key: "request", title: "准备绘图要求" },
    { key: "rasterize", title: "绘制原生网格" },
  ],
  examples: [
    {
      title: "免费回放小熊指令",
      params: { name: "晒太阳的小熊", commands: JSON.stringify(INSTRUCT_EXAMPLE) },
      diagram: { edges: [{ source: "step:request", target: "step:rasterize" }] },
    },
    {
      title: "文字设计笑脸三明治",
      params: { name: "笑脸三明治", brief: "三角三明治举着一把叉子，黑色轮廓，夹层清晰，蓝天和简洁草地背景。" },
      diagram: {
        edges: [
          { source: "step:request", target: `child:${TEXTS_GENERATE}` },
          { source: `child:${TEXTS_GENERATE}`, target: "step:rasterize" },
        ],
      },
    },
  ],
  timeout_ms: 600_000,
  async run(ctx, p) {
    const request = await ctx.step("request", async () => (p.brief === undefined ? null : instructionRequest(p.brief)));
    let raw: string, model: string;
    if (p.commands !== undefined) {
      raw = p.commands;
      model = "离线指令，未调用模型";
    } else {
      if (request === null) throw Error("instruction request is missing");
      await ctx.submitChild("drawing", TEXTS_GENERATE, { ...request }, { required: false });
      const child = (await ctx.awaitChildren(["drawing"])).children.drawing;
      if (child === undefined) throw Error("drawing child is missing");
      if (child.state !== "SUCCEEDED") return ctx.fail("PIXEL_BUS_WRITE_FAILED", `绘图设计失败（${child.code}）`);
      const result = TextsResult.parse(child.result);
      raw = JSON.stringify(result.output);
      model = result.model;
    }
    const grid = await ctx.step("rasterize", async () => {
      let value: unknown;
      try {
        value = JSON.parse(raw);
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        return ctx.fail("PIXEL_BUS_WRITE_INVALID", "绘图指令不是合法 JSON");
      }
      const parsed = Drawing.safeParse(value);
      if (!parsed.success)
        return ctx.fail(
          "PIXEL_BUS_WRITE_INVALID",
          parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("；"),
        );
      return drawCommands(parsed.data);
    });
    return finishSingle(
      ctx,
      info,
      p,
      ctx.seed(),
      { title: p.name, grid, fidelity: null, exact: true, detail: "受限指令在 38×52 原格上依次覆盖，不缩放、不合色。" },
      {
        before: [
          step("绘图依据", model, [
            {
              kind: "LIST",
              title: "创作要求与实际指令",
              entries: [model, ...(request === null ? [] : request.messages.map((m) => m.content)), raw],
            },
          ]),
        ],
      },
    );
  },
});
export const labInstruct = { info, job };
